import { z } from "zod";

const Env = z.object({
  API_URL: z.string().url().default("http://localhost:3000"),
  /** The team's API key. Read only on the server: pages and server actions call the API, the browser never does. */
  WEB_API_KEY: z.string().min(1).optional(),
});
const env = () => Env.parse({ API_URL: process.env.API_URL || undefined, WEB_API_KEY: process.env.WEB_API_KEY || undefined });

export const Id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const CHARTS = ["bar", "line", "table", "number"] as const;
export const ChartSchema = z.object({ type: z.enum(CHARTS), x: z.string().nullable(), y: z.string().nullable() });
export type Chart = z.infer<typeof ChartSchema>;

const TableSchema = z.object({
  name: z.string(),
  rows: z.number().nullable(),
  columns: z.array(z.object({ name: z.string(), type: z.string() })),
});
export const SourceSchema = z.object({
  id: z.number(),
  name: z.string(),
  host: z.string(),
  schema: z.string(),
  hiddenColumns: z.array(z.string()),
  minCellSize: z.number(),
  tables: z.array(TableSchema),
  introspectedAt: z.string(),
});
export type Source = z.infer<typeof SourceSchema>;
export const SourceListSchema = z.object({ items: z.array(SourceSchema) });

const Cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const AnswerSchema = z.object({
  questionId: z.number(),
  title: z.string(),
  sql: z.string(),
  writtenBy: z.enum(["claude", "rules", "person"]),
  chart: ChartSchema,
  assumptions: z.array(z.string()),
  columns: z.array(z.object({ name: z.string(), type: z.string() })),
  rows: z.array(z.array(Cell)),
  truncated: z.boolean(),
  suppressed: z.number(),
  durationMs: z.number(),
});
export type Answer = z.infer<typeof AnswerSchema>;

export const ReportSchema = z.object({
  id: z.number(),
  sourceId: z.number(),
  title: z.string(),
  question: z.string().nullable(),
  sql: z.string(),
  chart: ChartSchema,
  lastRunAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Report = z.infer<typeof ReportSchema>;
export const ReportListSchema = z.object({ items: z.array(ReportSchema), next: z.number().nullable() });

export const QuestionListSchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      sourceId: z.number(),
      question: z.string().nullable(),
      sql: z.string().nullable(),
      writtenBy: z.enum(["claude", "rules", "person"]),
      outcome: z.enum(["answered", "refused", "failed", "unanswerable"]),
      reason: z.string().nullable(),
      rowCount: z.number().nullable(),
      durationMs: z.number().nullable(),
      createdAt: z.string(),
    }),
  ),
  next: z.number().nullable(),
});
export type Question = z.infer<typeof QuestionListSchema>["items"][number];

const ErrorBody = z.object({
  error: z.string(),
  issues: z.object({ formErrors: z.array(z.string()), fieldErrors: z.record(z.string(), z.array(z.string())) }).optional(),
});

export class NotConfigured extends Error {}
export const configured = () => Boolean(env().WEB_API_KEY);

async function call(path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  const { API_URL, WEB_API_KEY } = env();
  if (!WEB_API_KEY) throw new NotConfigured("WEB_API_KEY is not set");
  return fetchImpl(new URL(path, API_URL), {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${WEB_API_KEY}`, "content-type": "application/json", ...init.headers },
  });
}

/** Server-side GET validated against the contract above, so API drift fails here, not as a broken page. Null on 404. */
export async function apiGet<T>(path: string, schema: z.ZodType<T>, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  const res = await call(path, {}, fetchImpl);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

type Written = { ok: true; data: unknown } | { ok: false; error: string; body: unknown };
export const apiPost = (path: string, body: unknown, fetchImpl: typeof fetch = fetch) => send("POST", path, body, fetchImpl);
export const apiPut = (path: string, body: unknown, fetchImpl: typeof fetch = fetch) => send("PUT", path, body, fetchImpl);
export const apiDelete = (path: string, fetchImpl: typeof fetch = fetch) => send("DELETE", path, undefined, fetchImpl);

/** A write for server actions. A 4xx comes back as its message so the form can show it; 5xx throws. */
async function send(method: "POST" | "PUT" | "DELETE", path: string, body: unknown, fetchImpl: typeof fetch): Promise<Written> {
  const res = await call(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, fetchImpl);
  if (res.ok) return { ok: true, data: res.status === 204 ? null : await res.json() };
  if (res.status >= 500) throw new Error(`API ${res.status} for ${path}`);
  const raw: unknown = await res.json().catch(() => null);
  const parsed = ErrorBody.safeParse(raw);
  if (!parsed.success) return { ok: false, error: `Request failed (${res.status})`, body: raw };
  // A validation 400 names the fields at fault, e.g. "question: must be one line of text".
  const { error, issues } = parsed.data;
  const details = [...(issues?.formErrors ?? []), ...Object.entries(issues?.fieldErrors ?? {}).map(([f, ms]) => `${f}: ${ms.join(", ")}`)];
  return { ok: false, error: details.length ? details.join("; ") : error, body: raw };
}
