import pg from "pg";
import type { Table } from "./connector.js";

interface Row {
  id: string;
  name: string;
  url_enc: string;
  host: string;
  schema_name: string;
  hidden_columns: string[];
  min_cell_size: number;
  tables: Table[];
  introspected_at: Date;
  created_at: Date;
}
export interface Source {
  id: number;
  name: string;
  urlEnc: string;
  host: string;
  schema: string;
  hiddenColumns: string[];
  minCellSize: number;
  tables: Table[];
  introspectedAt: Date;
  createdAt: Date;
}
const toSource = (r: Row): Source => ({
  id: Number(r.id),
  name: r.name,
  urlEnc: r.url_enc,
  host: r.host,
  schema: r.schema_name,
  hiddenColumns: r.hidden_columns,
  minCellSize: r.min_cell_size,
  tables: r.tables,
  introspectedAt: r.introspected_at,
  createdAt: r.created_at,
});

export class SourceRepository {
  constructor(private readonly pool: pg.Pool) {}

  async list(apiKeyId: number): Promise<Source[]> {
    const { rows } = await this.pool.query<Row>("SELECT * FROM sources WHERE api_key_id = $1 ORDER BY lower(name) LIMIT 100", [apiKeyId]);
    return rows.map(toSource);
  }

  async get(apiKeyId: number, id: number): Promise<Source | undefined> {
    const { rows } = await this.pool.query<Row>("SELECT * FROM sources WHERE id = $1 AND api_key_id = $2", [id, apiKeyId]);
    return rows[0] && toSource(rows[0]);
  }

  /** "taken": the key already has a source with that name. */
  async create(apiKeyId: number, s: Omit<Source, "id" | "introspectedAt" | "createdAt">): Promise<Source | "taken"> {
    try {
      const { rows } = await this.pool.query<Row>(
        `INSERT INTO sources (api_key_id, name, url_enc, host, schema_name, hidden_columns, min_cell_size, tables)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [apiKeyId, s.name, s.urlEnc, s.host, s.schema, s.hiddenColumns, s.minCellSize, JSON.stringify(s.tables)],
      );
      return toSource(rows[0]!);
    } catch (err) {
      if (err instanceof pg.DatabaseError && err.code === "23505") return "taken";
      throw err;
    }
  }

  async update(
    apiKeyId: number,
    id: number,
    u: { hiddenColumns?: string[]; minCellSize?: number; tables?: Table[] },
  ): Promise<Source | undefined> {
    const { rows } = await this.pool.query<Row>(
      `UPDATE sources SET hidden_columns = coalesce($3, hidden_columns), min_cell_size = coalesce($4, min_cell_size),
         tables = coalesce($5, tables), introspected_at = CASE WHEN $5::jsonb IS NULL THEN introspected_at ELSE now() END
       WHERE id = $1 AND api_key_id = $2 RETURNING *`,
      [id, apiKeyId, u.hiddenColumns ?? null, u.minCellSize ?? null, u.tables ? JSON.stringify(u.tables) : null],
    );
    return rows[0] && toSource(rows[0]);
  }
}
