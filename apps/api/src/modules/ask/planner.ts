import type { Table } from "../sources/connector.js";

export const CHARTS = ["bar", "line", "table", "number"] as const;
export interface Chart {
  type: (typeof CHARTS)[number];
  x: string | null;
  y: string | null;
}
export interface Plan {
  sql: string;
  title: string;
  chart: Chart;
  assumptions: string[];
}

const NUMERIC = /int|numeric|double|real|decimal|float/;
const TEMPORAL = /year|term|date|month|cohort|semester|quarter/;
const q = (id: string) => `"${id.replace(/"/g, '""')}"`;
const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const ACRONYMS = new Set(["gpa", "id", "sat", "act", "fte", "lms", "sis"]);
const label = (col: string) =>
  col
    .split("_")
    .map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w))
    .join(" ");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// "students" matches "student"; "majors" matches "major".
const stem = (w: string) => w.replace(/(ies)$/, "y").replace(/(s)$/, "");

/** How well a phrase names a column or table: all of its words appear, compared by stem. */
function matches(phrase: string[], name: string): boolean {
  const want = words(label(name)).map(stem);
  const have = new Set(phrase.map(stem));
  return want.length > 0 && want.every((w) => have.has(w) || [...have].some((h) => h.startsWith(w) && w.length >= 3));
}

/**
 * Without Claude: answers one-table questions such as "How many students by major?" or "Average GPA by cohort year
 * for first-gen students". It finds the table, an optional metric (average, total, median), an optional "by" column and
 * yes/no columns named in the question. Anything else returns null and the person is told to ask Claude or write SQL.
 */
export function planByRules(question: string, tables: Table[]): Plan | null {
  const text = question.toLowerCase();
  const all = words(text);
  const byPhrase = /\b(?:by|per|for each|across)\s+([a-z0-9 _-]+?)(?=\s+(?:for|among|with|where|who|in|over)\b|[?.!,]|$)/.exec(text)?.[1];
  const metricMatch = /\b(average|avg|mean|median|total|sum of)\s+([a-z0-9 _-]+?)(?=\s+(?:by|per|for|among|of|in)\b|[?.!,]|$)/.exec(text);
  const byIn = (t: Table) =>
    byPhrase
      ? t.columns.find((c) => matches(words(byPhrase), c.name) && words(byPhrase).length <= words(label(c.name)).length + 1)
      : undefined;
  const metricIn = (t: Table) =>
    metricMatch ? t.columns.find((c) => NUMERIC.test(c.type) && matches(words(metricMatch[2]!), c.name)) : undefined;
  const fits = (t: Table) => (!byPhrase || byIn(t)) && (!metricMatch || metricIn(t));
  // The table the question names; failing that, the one table that has the columns it names.
  const named = tables.filter((t) => matches(all, t.name)).sort((a, b) => b.name.length - a.name.length);
  const unnamed = byPhrase || metricMatch ? tables.filter(fits) : [];
  const table = named.length ? named.find(fits) : unnamed.length === 1 ? unnamed[0] : undefined;
  if (!table) return null;
  const cols = table.columns;
  const by = byIn(table);
  const metricCol = metricIn(table);
  const kind = metricMatch?.[1];

  // Yes/no columns named in the question become filters: "first-gen students" is WHERE first_gen.
  const flags = cols.filter((c) => c.type === "boolean" && c !== by && matches(all, c.name));

  const n = `${q(table.name)}`;
  const count = `count(*) AS ${q("n")}`;
  let metric = count;
  let y = "n";
  let what = `${cap(label(table.name))}`;
  if (metricCol && kind) {
    const fn =
      kind === "median"
        ? `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${q(metricCol.name)})`
        : `${kind === "total" || kind === "sum of" ? "sum" : "avg"}(${q(metricCol.name)})`;
    const name = `${kind === "sum of" ? "total" : kind === "avg" || kind === "mean" ? "average" : kind}_${metricCol.name}`;
    metric = `round(${fn}::numeric, 2) AS ${q(name)}, ${count}`;
    y = name;
    what = `${cap(kind === "sum of" ? "total" : kind === "avg" || kind === "mean" ? "average" : kind)} ${label(metricCol.name)}`;
  }
  const where = flags.length ? ` WHERE ${flags.map((f) => q(f.name)).join(" AND ")}` : "";
  const scope = flags.length ? ` (${flags.map((f) => label(f.name)).join(", ")})` : "";
  const assumptions = flags.map((f) => `Only rows where ${f.name} is true.`);

  if (!by) {
    return { sql: `SELECT ${metric} FROM ${n}${where}`, title: `${what}${scope}`, chart: { type: "number", x: null, y }, assumptions };
  }
  const temporal = TEMPORAL.test(by.name);
  return {
    sql: `SELECT ${q(by.name)}, ${metric} FROM ${n}${where} GROUP BY 1 ORDER BY ${temporal ? "1" : `${q(y)} DESC`} LIMIT 50`,
    title: `${what} by ${label(by.name)}${scope}`,
    chart: { type: temporal ? "line" : "bar", x: by.name, y },
    assumptions,
  };
}
