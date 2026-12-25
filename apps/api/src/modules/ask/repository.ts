import pg from "pg";
import type { Chart } from "./planner.js";

export type WrittenBy = "claude" | "rules" | "person";
export type Outcome = "answered" | "refused" | "failed" | "unanswerable";
export interface LogEntry {
  sourceId: number;
  question: string | null;
  sql: string | null;
  writtenBy: WrittenBy;
  outcome: Outcome;
  reason: string | null;
  rowCount: number | null;
  durationMs: number | null;
}
interface QuestionRow {
  id: string;
  source_id: string;
  question: string | null;
  sql: string | null;
  written_by: WrittenBy;
  outcome: Outcome;
  reason: string | null;
  row_count: number | null;
  duration_ms: number | null;
  created_at: Date;
}
interface ReportRow {
  id: string;
  source_id: string;
  title: string;
  question: string | null;
  sql: string;
  chart: Chart;
  last_run_at: Date | null;
  created_at: Date;
}
export interface Report {
  id: number;
  sourceId: number;
  title: string;
  question: string | null;
  sql: string;
  chart: Chart;
  lastRunAt: Date | null;
  createdAt: Date;
}
const toReport = (r: ReportRow): Report => ({
  id: Number(r.id),
  sourceId: Number(r.source_id),
  title: r.title,
  question: r.question,
  sql: r.sql,
  chart: r.chart,
  lastRunAt: r.last_run_at,
  createdAt: r.created_at,
});
const toEntry = (r: QuestionRow) => ({
  id: Number(r.id),
  sourceId: Number(r.source_id),
  question: r.question,
  sql: r.sql,
  writtenBy: r.written_by,
  outcome: r.outcome,
  reason: r.reason,
  rowCount: r.row_count,
  durationMs: r.duration_ms,
  createdAt: r.created_at,
});

export class AskRepository {
  constructor(private readonly pool: pg.Pool) {}

  /** Every question is recorded, answered or not: the record of who looked at what. */
  async log(apiKeyId: number, e: LogEntry): Promise<number> {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO questions (api_key_id, source_id, question, sql, written_by, outcome, reason, row_count, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [apiKeyId, e.sourceId, e.question, e.sql, e.writtenBy, e.outcome, e.reason, e.rowCount, e.durationMs],
    );
    return Number(rows[0]!.id);
  }

  async questions(apiKeyId: number, limit: number, before?: number) {
    const { rows } = await this.pool.query<QuestionRow>(
      `SELECT * FROM questions WHERE api_key_id = $1 AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $3`,
      [apiKeyId, before ?? null, limit],
    );
    return rows.map(toEntry);
  }

  /** "taken": the key already has a report with that title. */
  async save(apiKeyId: number, r: Omit<Report, "id" | "lastRunAt" | "createdAt">): Promise<Report | "taken"> {
    try {
      const { rows } = await this.pool.query<ReportRow>(
        `INSERT INTO reports (api_key_id, source_id, title, question, sql, chart) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [apiKeyId, r.sourceId, r.title, r.question, r.sql, JSON.stringify(r.chart)],
      );
      return toReport(rows[0]!);
    } catch (err) {
      if (err instanceof pg.DatabaseError && err.code === "23505") return "taken";
      throw err;
    }
  }

  async reports(apiKeyId: number, limit: number, before?: number): Promise<Report[]> {
    const { rows } = await this.pool.query<ReportRow>(
      `SELECT * FROM reports WHERE api_key_id = $1 AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $3`,
      [apiKeyId, before ?? null, limit],
    );
    return rows.map(toReport);
  }

  async report(apiKeyId: number, id: number): Promise<Report | undefined> {
    const { rows } = await this.pool.query<ReportRow>("SELECT * FROM reports WHERE id = $1 AND api_key_id = $2", [id, apiKeyId]);
    return rows[0] && toReport(rows[0]);
  }

  async ran(id: number) {
    await this.pool.query("UPDATE reports SET last_run_at = now() WHERE id = $1", [id]);
  }

  async remove(apiKeyId: number, id: number): Promise<boolean> {
    const { rowCount } = await this.pool.query("DELETE FROM reports WHERE id = $1 AND api_key_id = $2", [id, apiKeyId]);
    return rowCount === 1;
  }
}
