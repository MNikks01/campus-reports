import type { Logger } from "pino";
import { decrypt } from "../../lib/crypto.js";
import type { Metrics } from "../../lib/metrics.js";
import { checkSql, type Shape, type Verdict } from "../guard/sql.js";
import { suppress } from "../guard/suppress.js";
import { SourceError, type Result, type SourceConnections } from "../sources/connector.js";
import type { Source } from "../sources/repository.js";
import { LlmError, type Context, type Llm } from "./claude.js";
import { planByRules, type Chart, type Plan } from "./planner.js";
import type { AskRepository, Outcome, WrittenBy } from "./repository.js";

export interface Answer {
  questionId: number;
  title: string;
  sql: string;
  writtenBy: WrittenBy;
  chart: Chart;
  assumptions: string[];
  columns: Result["columns"];
  rows: unknown[][];
  truncated: boolean;
  /** Rows whose figures were blanked because their count was below the source's minimum group size. */
  suppressed: number;
  durationMs: number;
}
/** Anything short of an answer. status is the HTTP status the route sends. */
export class AskError extends Error {
  constructor(
    message: string,
    readonly outcome: Exclude<Outcome, "answered">,
    readonly status: 422 | 503,
    readonly questionId: number,
    readonly sql: string | null,
  ) {
    super(message);
  }
}

export interface AskDeps {
  repo: AskRepository;
  connections: SourceConnections;
  llm: Llm;
  metrics: Metrics;
  log: Logger;
  key: Buffer;
  maxRows: number;
}

/** What a question may read: the source's tables minus hidden columns. */
export function shapeOf(s: Source): Shape {
  const hidden = new Set(s.hiddenColumns);
  return {
    schema: s.schema,
    tables: new Map(s.tables.map((t) => [t.name.toLowerCase(), new Set(t.columns.map((c) => c.name.toLowerCase()))])),
    hidden,
  };
}
export const contextOf = (s: Source): Context => ({
  schema: s.schema,
  minCellSize: s.minCellSize,
  tables: s.tables.map((t) => ({ ...t, columns: t.columns.filter((c) => !s.hiddenColumns.includes(`${t.name}.${c.name}`.toLowerCase())) })),
});

/** The guard plus this source's policy: with a minimum group size, every report must carry a count to suppress on. */
async function check(sql: string, s: Source): Promise<Verdict> {
  const v = await checkSql(sql, shapeOf(s));
  if (v.ok && s.minCellSize > 0 && !v.aggregates.some((a) => a.count))
    return { ok: false, rule: "needs_count", message: "Reports here must include a count(*) per row, so small groups can be hidden." };
  return v;
}

export class AskService {
  constructor(private readonly d: AskDeps) {}

  private async run(s: Source, sql: string, v: Extract<Verdict, { ok: true }>) {
    const started = performance.now();
    const raw = await this.d.metrics.track(
      "source",
      () => this.d.connections.run(s.id, decrypt(s.urlEnc, this.d.key), s.schema, v.sql, this.d.maxRows),
      (e) => e instanceof SourceError && e.kind !== "connect",
    );
    const { result, suppressed } = suppress(raw, v.aggregates, s.minCellSize);
    this.d.metrics.suppressedRows.inc(suppressed);
    return { result, suppressed, durationMs: Math.round(performance.now() - started), sql };
  }

  /** Claude writes the SQL when it is set up, with one rewrite if the guard or Postgres refuses it; otherwise the keyword planner. */
  private async plan(question: string, s: Source): Promise<{ plan: Plan; by: WrittenBy } | { unanswerable: string }> {
    if (this.d.llm.enabled) {
      try {
        const w = await this.d.metrics.track("anthropic", () => this.d.llm.write(question, contextOf(s)));
        if ("unanswerable" in w) return w;
        return { plan: w.plan, by: "claude" };
      } catch (err) {
        if (!(err instanceof LlmError)) throw err;
        this.d.log.warn({ err: err.message }, "Claude could not write the query; trying the keyword planner");
      }
    }
    const plan = planByRules(question, contextOf(s).tables);
    return plan
      ? { plan, by: "rules" }
      : { unanswerable: "I could not match that to the data. Try a question like 'How many students by major?', or send SQL." };
  }

  private async attempt(apiKeyId: number, s: Source, question: string | null, plan: Plan, by: WrittenBy): Promise<Answer> {
    const fail = async (outcome: Exclude<Outcome, "answered">, reason: string, status: 422 | 503, sql: string) => {
      this.d.metrics.questions.inc({ outcome, written_by: by });
      const id = await this.d.repo.log(apiKeyId, {
        sourceId: s.id,
        question,
        sql,
        writtenBy: by,
        outcome,
        reason,
        rowCount: null,
        durationMs: null,
      });
      return new AskError(reason, outcome, status, id, sql);
    };
    let current = plan;
    for (let round = 0; ; round++) {
      const v = await check(current.sql, s);
      let problem: string;
      if (v.ok) {
        try {
          const r = await this.run(s, current.sql, v);
          this.d.metrics.questions.inc({ outcome: "answered", written_by: by });
          const questionId = await this.d.repo.log(apiKeyId, {
            sourceId: s.id, question, sql: current.sql, writtenBy: by, outcome: "answered", reason: null, rowCount: r.result.rows.length, durationMs: r.durationMs,
          }); // prettier-ignore
          return {
            questionId, title: current.title, sql: current.sql, writtenBy: by, chart: current.chart, assumptions: current.assumptions,
            columns: r.result.columns, rows: r.result.rows, truncated: r.result.truncated, suppressed: r.suppressed, durationMs: r.durationMs,
          }; // prettier-ignore
        } catch (err) {
          if (!(err instanceof SourceError)) throw err;
          if (err.kind === "connect") throw await fail("failed", err.message, 503, current.sql);
          if (err.kind === "timeout") throw await fail("failed", err.message, 422, current.sql);
          problem = err.message;
        }
      } else problem = v.message;
      // One rewrite by Claude, told what went wrong. Rules and people get the error back.
      if (by !== "claude" || round > 0 || question === null) throw await fail(v.ok ? "failed" : "refused", problem, 422, current.sql);
      try {
        const w = await this.d.metrics.track("anthropic", () =>
          this.d.llm.write(question, contextOf(s), { sql: current.sql, error: problem }),
        );
        if ("unanswerable" in w) throw await fail("unanswerable", w.unanswerable, 422, current.sql);
        current = w.plan;
      } catch (err) {
        if (err instanceof LlmError) throw await fail(v.ok ? "failed" : "refused", problem, 422, current.sql);
        throw err;
      }
    }
  }

  async ask(apiKeyId: number, s: Source, question: string): Promise<Answer> {
    const p = await this.plan(question, s);
    if ("unanswerable" in p) {
      this.d.metrics.questions.inc({ outcome: "unanswerable", written_by: this.d.llm.enabled ? "claude" : "rules" });
      const id = await this.d.repo.log(apiKeyId, {
        sourceId: s.id, question, sql: null, writtenBy: this.d.llm.enabled ? "claude" : "rules", outcome: "unanswerable", reason: p.unanswerable, rowCount: null, durationMs: null,
      }); // prettier-ignore
      throw new AskError(p.unanswerable, "unanswerable", 422, id, null);
    }
    return this.attempt(apiKeyId, s, question, p.plan, p.by);
  }

  /** SQL a person wrote, or a saved report: the same guard, no rewrite. */
  runSql(apiKeyId: number, s: Source, sql: string, title: string, chart: Chart, question: string | null = null): Promise<Answer> {
    return this.attempt(apiKeyId, s, question, { sql, title, chart, assumptions: [] }, "person");
  }

  check = check;
}
