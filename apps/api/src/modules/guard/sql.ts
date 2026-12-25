import { parse } from "libpg-query";

/** What a question may read on one source. Table and column names are lower case. */
export interface Shape {
  schema: string;
  tables: Map<string, Set<string>>;
  /** "table.column" entries no query may read. */
  hidden: Set<string>;
}

export type Rule =
  | "syntax"
  | "one_statement"
  | "select_only"
  | "unknown_table"
  | "other_schema"
  | "hidden_column"
  | "star"
  | "function"
  | "cast"
  | "parameter"
  | "needs_count";

export interface Aggregate {
  /** The output column's name, as Postgres names it. */
  name: string;
  count: boolean;
}
export type Verdict = { ok: true; sql: string; aggregates: Aggregate[]; grouped: boolean } | { ok: false; rule: Rule; message: string };

const AGGREGATES = new Set([
  "count",
  "sum",
  "avg",
  "min",
  "max",
  "stddev",
  "stddev_samp",
  "stddev_pop",
  "variance",
  "percentile_cont",
  "percentile_disc",
  "mode",
]);

/**
 * Functions a report may call: aggregates, windows, arithmetic, text and dates. Anything else is refused, so a query
 * cannot sleep, read files, call dblink, or reach system information through a function.
 */
const FUNCTIONS = new Set([
  "count", "sum", "avg", "min", "max", "stddev", "stddev_samp", "stddev_pop", "variance", "percentile_cont", "percentile_disc",
  "mode", "bool_and", "bool_or", "string_agg", "round", "floor", "ceil", "ceiling", "abs", "trunc", "lower", "upper", "initcap",
  "btrim", "ltrim", "rtrim", "length", "concat", "concat_ws", "substring", "substr", "split_part", "left", "right", "replace",
  "position", "date_trunc", "date_part", "extract", "to_char", "now", "age", "make_date", "rank", "dense_rank", "row_number",
  "ntile", "lag", "lead", "first_value", "last_value", "cume_dist", "percent_rank", "nullif", "greatest", "least", "timezone",
]); // prettier-ignore

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined =>
  isNode(v) && isNode(v.String) && typeof v.String.sval === "string" ? v.String.sval : undefined;
const names = (list: unknown): string[] => (Array.isArray(list) ? list.map(str).filter((s): s is string => s !== undefined) : []);
const fail = (rule: Rule, message: string): Verdict => ({ ok: false, rule, message });

/** Every node in the tree, depth first, with the key it sits under. */
function* walk(v: unknown, key = ""): Generator<[string, unknown]> {
  if (Array.isArray(v)) for (const x of v) yield* walk(x, key);
  else if (isNode(v)) {
    yield [key, v];
    for (const [k, x] of Object.entries(v)) yield* walk(x, k);
  }
}

/** The top-level query's aggregate output columns, by the name Postgres gives them. */
function aggregates(select: Node): Aggregate[] {
  let s: Node = select;
  // UNION, INTERSECT, EXCEPT: the left branch names the columns.
  while (s.op !== undefined && s.op !== "SETOP_NONE" && isNode(s.larg)) s = s.larg;
  const out: Aggregate[] = [];
  for (const t of Array.isArray(s.targetList) ? s.targetList : []) {
    const rt = isNode(t) && isNode(t.ResTarget) ? t.ResTarget : undefined;
    if (!rt) continue;
    const fns = [...walk(rt.val)].flatMap(([k, n]) =>
      k === "FuncCall" && isNode(n) ? [names(n.funcname).at(-1)?.toLowerCase() ?? ""] : [],
    );
    if (!fns.some((f) => AGGREGATES.has(f))) continue;
    // Postgres names an unnamed column after its outermost function, as in round(avg(gpa)) -> "round".
    out.push({ name: typeof rt.name === "string" ? rt.name : (fns[0] ?? "?column?"), count: fns[0] === "count" });
  }
  return out;
}

/** Checks a query against the real Postgres parser before it goes anywhere near the source. */
export async function checkSql(raw: string, shape: Shape): Promise<Verdict> {
  const sql = raw.trim().replace(/;\s*$/, "");
  let tree: unknown;
  try {
    tree = await parse(sql);
  } catch (err) {
    return fail("syntax", `The SQL does not parse: ${err instanceof Error ? err.message : "syntax error"}`);
  }
  const stmts = isNode(tree) && Array.isArray(tree.stmts) ? tree.stmts : [];
  if (stmts.length !== 1) return fail("one_statement", "Send exactly one query.");
  const root = isNode(stmts[0]) && isNode(stmts[0].stmt) ? stmts[0].stmt : {};
  if (!isNode(root.SelectStmt)) return fail("select_only", "Only SELECT queries can run here.");

  const ctes = new Set<string>();
  for (const [key, n] of walk(root))
    if (key === "CommonTableExpr" && isNode(n) && typeof n.ctename === "string") ctes.add(n.ctename.toLowerCase());
  const hiddenNames = new Set([...shape.hidden].map((h) => h.split(".").at(-1)!));

  for (const [key, n] of walk(root)) {
    if (!isNode(n)) continue;
    if (key.endsWith("Stmt") && key !== "SelectStmt") return fail("select_only", "Only SELECT queries can run here.");
    if (key === "intoClause" || key === "lockingClause") return fail("select_only", "SELECT INTO and FOR UPDATE are not allowed.");
    if (key === "RangeFunction" || key === "RangeTableFunc" || key === "RangeTableSample")
      return fail("function", "Functions and samples in FROM are not allowed.");
    if (key === "ParamRef") return fail("parameter", "Parameters are not allowed.");
    if (key === "RangeVar") {
      const schema = typeof n.schemaname === "string" ? n.schemaname.toLowerCase() : undefined;
      const rel = typeof n.relname === "string" ? n.relname.toLowerCase() : "";
      if (schema && schema !== shape.schema.toLowerCase()) return fail("other_schema", `Only tables in ${shape.schema} can be read.`);
      if (!shape.tables.has(rel) && !(schema === undefined && ctes.has(rel)))
        return fail("unknown_table", `There is no table called ${rel}.`);
    }
    if (key === "ColumnRef") {
      const fields = Array.isArray(n.fields) ? n.fields : [];
      if (fields.some((f) => isNode(f) && "A_Star" in f)) return fail("star", "Name the columns you need instead of using *.");
      const col = names(fields).at(-1)?.toLowerCase();
      // By name, whatever the table or alias: a hidden column cannot be reached through an alias either.
      if (col && hiddenNames.has(col)) return fail("hidden_column", `${col} is not available for reporting.`);
    }
    if (key === "FuncCall") {
      const fn = names(n.funcname).map((s) => s.toLowerCase());
      const name = fn.at(-1) ?? "";
      if ((fn.length > 1 && fn[0] !== "pg_catalog") || !FUNCTIONS.has(name))
        return fail("function", `The function ${fn.join(".")} is not allowed.`);
    }
    if (key === "typeName" || key === "TypeName") {
      const t = names(n.names).at(-1)?.toLowerCase() ?? "";
      if (t.startsWith("reg") || t.startsWith("pg_")) return fail("cast", `Casting to ${t} is not allowed.`);
    }
  }
  const select = root.SelectStmt;
  return { ok: true, sql, aggregates: aggregates(select), grouped: Array.isArray(select.groupClause) && select.groupClause.length > 0 };
}
