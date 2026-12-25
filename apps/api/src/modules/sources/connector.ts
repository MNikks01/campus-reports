import pg from "pg";
import type { Logger } from "pino";

export interface Column {
  name: string;
  type: string;
}
export interface Table {
  name: string;
  rows: number | null;
  columns: Column[];
}
export interface Result {
  columns: Column[];
  rows: unknown[][];
  truncated: boolean;
}
/** A failed query on a source. timeout: Postgres cancelled it. The message is Postgres's own, which is safe to show. */
export class SourceError extends Error {
  constructor(
    message: string,
    readonly kind: "connect" | "timeout" | "query",
  ) {
    super(message);
  }
}

interface Options {
  statementTimeoutMs: number;
  connectTimeoutMs: number;
}

const TYPE_NAMES: Record<number, string> = {
  16: "boolean", 20: "integer", 21: "integer", 23: "integer", 700: "number", 701: "number", 1700: "number",
  25: "text", 1043: "text", 1042: "text", 1082: "date", 1114: "timestamp", 1184: "timestamp",
}; // prettier-ignore
// Booleans and numbers are converted; big integers and numerics too when they fit. Everything else, dates included, stays as
// the text Postgres sends, which is how a report shows it.
function typeParser(oid: number): (v: string) => unknown {
  if (oid === 16) return (v) => v === "t";
  if (oid === 21 || oid === 23 || oid === 700 || oid === 701 || oid === 1700) return Number;
  if (oid === 20) return (v) => (Number.isSafeInteger(Number(v)) ? Number(v) : v);
  return (v) => v;
}

function toError(err: unknown): SourceError {
  if (err instanceof pg.DatabaseError) {
    if (err.code === "57014") return new SourceError("The query took too long and was stopped.", "timeout");
    return new SourceError(err.message, "query");
  }
  return new SourceError("Could not reach the source database.", "connect");
}

/** Connections to institutions' databases: one small pool per source, and every query read-only with a timeout. */
export class SourceConnections {
  private readonly pools = new Map<number, { url: string; pool: pg.Pool }>();

  constructor(
    private readonly o: Options,
    private readonly log: Logger,
  ) {}

  private config(url: string): pg.PoolConfig {
    return {
      connectionString: url,
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: this.o.connectTimeoutMs,
      // A second lock on writing, under the read-only transaction each query runs in.
      options: `-c default_transaction_read_only=on -c statement_timeout=${this.o.statementTimeoutMs}`,
      application_name: "campus-reports",
      types: { getTypeParser: typeParser },
    };
  }

  private pool(id: number, url: string): pg.Pool {
    const cached = this.pools.get(id);
    if (cached?.url === url) return cached.pool;
    void cached?.pool.end();
    const pool = new pg.Pool(this.config(url));
    pool.on("error", (err) => this.log.warn({ err: err.message, sourceId: id }, "idle source connection failed"));
    this.pools.set(id, { url, pool });
    return pool;
  }

  /**
   * Connects once with a throwaway client: refuses a role that can write or administer, then reads what it may select.
   * A source must be read through a read-only role, so that even a query that got past the guard could not change data.
   */
  async inspect(url: string, schema: string): Promise<Table[]> {
    const client = new pg.Client(this.config(url));
    try {
      await client.connect();
    } catch (err) {
      throw toError(err);
    }
    try {
      const role = await client.query<{ powerful: boolean; writes: boolean; owns: boolean; creates: boolean | null; exists: boolean }>(
        `SELECT r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls AS powerful,
           EXISTS (SELECT 1 FROM information_schema.table_privileges
                   WHERE grantee IN (current_user, 'PUBLIC') AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
                     -- PUBLIC may update pg_settings: that is how SET works, not a write to data.
                     AND table_schema NOT IN ('pg_catalog', 'information_schema')) AS writes,
           EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE c.relowner = r.oid AND n.nspname NOT IN ('pg_catalog', 'information_schema')) AS owns,
           EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1) AS exists,
           CASE WHEN EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1) THEN has_schema_privilege($1, 'CREATE') END AS creates
         FROM pg_roles r WHERE r.rolname = current_user`,
        [schema],
      );
      const r = role.rows[0];
      if (!r?.exists) throw new SourceError(`There is no schema called ${schema}.`, "query");
      if (r.powerful || r.writes || r.owns || r.creates)
        throw new SourceError("Connect with a read-only role: this one can change data or administer the database.", "query");
      const { rows } = await client.query<{ table_name: string; column_name: string; data_type: string; estimate: number | null }>(
        `SELECT c.table_name, c.column_name, c.data_type,
           (SELECT greatest(k.reltuples, 0)::bigint FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace
             WHERE n.nspname = c.table_schema AND k.relname = c.table_name) AS estimate
         FROM information_schema.columns c
         JOIN information_schema.tables t USING (table_schema, table_name)
         WHERE c.table_schema = $1 AND t.table_type IN ('BASE TABLE', 'VIEW')
           AND has_table_privilege(quote_ident(c.table_schema) || '.' || quote_ident(c.table_name), 'SELECT')
         ORDER BY c.table_name, c.ordinal_position
         LIMIT 5000`,
        [schema],
      );
      const tables = new Map<string, Table>();
      for (const row of rows) {
        const t = tables.get(row.table_name) ?? { name: row.table_name, rows: row.estimate, columns: [] };
        t.columns.push({ name: row.column_name, type: row.data_type });
        tables.set(row.table_name, t);
      }
      return [...tables.values()];
    } catch (err) {
      throw err instanceof SourceError ? err : toError(err);
    } finally {
      await client.end().catch(() => {});
    }
  }

  /** Runs one checked query in a read-only transaction, confined to the source's schema, and returns at most maxRows rows. */
  async run(id: number, url: string, schema: string, sql: string, maxRows: number): Promise<Result> {
    let client: pg.PoolClient;
    try {
      client = await this.pool(id, url).connect();
    } catch (err) {
      throw toError(err);
    }
    try {
      await client.query("BEGIN READ ONLY");
      await client.query(`SET LOCAL search_path TO ${client.escapeIdentifier(schema)}`);
      await client.query(`SET LOCAL statement_timeout = ${Math.trunc(this.o.statementTimeoutMs)}`);
      // The newline keeps a trailing -- comment in the query from swallowing the wrapper.
      // The extended protocol takes one statement only, so even SQL that slipped past the guard cannot close the wrapper and add another.
      const res = await client.query<unknown[]>({
        text: `SELECT * FROM (\n${sql}\n) AS report LIMIT ${maxRows + 1}`,
        rowMode: "array",
        queryMode: "extended",
      });
      await client.query("ROLLBACK");
      return {
        columns: res.fields.map((f) => ({ name: f.name, type: TYPE_NAMES[f.dataTypeID] ?? "text" })),
        rows: res.rows.slice(0, maxRows),
        truncated: res.rows.length > maxRows,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw toError(err);
    } finally {
      client.release();
    }
  }

  forget(id: number) {
    void this.pools.get(id)?.pool.end();
    this.pools.delete(id);
  }

  async closeAll() {
    await Promise.allSettled([...this.pools.values()].map((p) => p.pool.end()));
    this.pools.clear();
  }
}

declare module "pg" {
  // pg 8.23 supports queryMode at run time; @types/pg does not list it yet.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- a merged declaration must repeat @types/pg's type parameters
  interface QueryConfig<I = any[]> {
    queryMode?: "extended";
  }
}
