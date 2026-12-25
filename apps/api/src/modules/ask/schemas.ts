import { z } from "zod";
import { line } from "../../lib/params.js";
import { CHARTS } from "./planner.js";

const Sql = z.string().trim().min(1).max(8_000);
const Col = z.string().max(63).nullable();
export const ChartBody = z.object({ type: z.enum(CHARTS), x: Col.default(null), y: Col.default(null) });
/** Ask in plain words, or send SQL directly; never both. */
export const AskBody = z.union([
  z.object({ question: line(500) }).strict(),
  z.object({ sql: Sql, title: line(120).optional(), chart: ChartBody.optional() }).strict(),
]);
export const ReportBody = z.object({
  sourceId: z.number().int().positive(),
  title: line(120),
  question: line(500).nullable().default(null),
  sql: Sql,
  chart: ChartBody,
});
export const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.coerce.number().int().positive().optional(),
});
