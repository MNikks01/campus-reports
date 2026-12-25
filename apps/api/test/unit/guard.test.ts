import { describe, expect, it } from "vitest";
import { checkSql, type Shape } from "../../src/modules/guard/sql.js";
import { suppress } from "../../src/modules/guard/suppress.js";

const shape: Shape = {
  schema: "sis",
  tables: new Map([
    ["students", new Set(["id", "email", "major", "gpa", "first_gen", "cohort_year"])],
    ["enrollments", new Set(["student_id", "term", "grade"])],
  ]),
  hidden: new Set(["students.email"]),
};
const ok = async (sql: string) => {
  const v = await checkSql(sql, shape);
  if (!v.ok) throw new Error(`refused: ${v.message}`);
  return v;
};
const rule = async (sql: string) => {
  const v = await checkSql(sql, shape);
  return v.ok ? "ok" : v.rule;
};

describe("checkSql", () => {
  it("passes a grouped report and names its aggregates", async () => {
    const v = await ok("SELECT major, count(*) AS n, round(avg(gpa), 2) AS avg_gpa FROM students GROUP BY 1 ORDER BY 2 DESC LIMIT 5;");
    expect(v.aggregates).toEqual([
      { name: "n", count: true },
      { name: "avg_gpa", count: false },
    ]);
    expect(v.grouped).toBe(true);
    expect((await ok("SELECT round(avg(gpa), 1), count(*) FROM students")).aggregates).toEqual([
      { name: "round", count: false },
      { name: "count", count: true },
    ]);
    expect(v.sql.endsWith(";")).toBe(false);
  });
  it("passes joins, CTEs, windows, CASE and FILTER", async () => {
    await ok(`WITH t AS (SELECT student_id, count(*) AS n FROM enrollments WHERE grade = 'F' GROUP BY 1)
      SELECT s.major, count(*) AS n, rank() OVER (ORDER BY count(*) DESC) FROM students s JOIN t ON t.student_id = s.id
      WHERE s.first_gen AND s.cohort_year BETWEEN 2022 AND 2024 GROUP BY s.major`);
    await ok("SELECT count(*) FILTER (WHERE gpa < 2) AS low, count(*) AS n FROM sis.students");
    await ok("SELECT CASE WHEN gpa >= 3 THEN 'high' ELSE 'low' END AS band, count(*) FROM students GROUP BY 1");
  });
  it("refuses anything but one SELECT", async () => {
    expect(await rule("SELECT 1; SELECT 2")).toBe("one_statement");
    expect(await rule("DELETE FROM students")).toBe("select_only");
    expect(await rule("UPDATE students SET gpa = 4")).toBe("select_only");
    expect(await rule("WITH x AS (DELETE FROM students RETURNING id) SELECT count(*) FROM x")).toBe("select_only");
    expect(await rule("SELECT major INTO copy FROM students")).toBe("select_only");
    expect(await rule("SELECT major FROM students FOR UPDATE")).toBe("select_only");
    expect(await rule("COPY students TO '/tmp/x'")).toBe("select_only");
    expect(await rule("SELEC major FROM students")).toBe("syntax");
  });
  it("refuses tables outside the source, and other schemas", async () => {
    expect(await rule("SELECT count(*) FROM staff")).toBe("unknown_table");
    expect(await rule("SELECT usename FROM pg_catalog.pg_user")).toBe("other_schema");
    expect(await rule("SELECT count(*) FROM pg_user")).toBe("unknown_table");
    expect(await rule("SELECT count(*) FROM information_schema.tables")).toBe("other_schema");
  });
  it("refuses hidden columns however they are reached, and *", async () => {
    expect(await rule("SELECT email FROM students")).toBe("hidden_column");
    expect(await rule("SELECT s.email FROM students s")).toBe("hidden_column");
    expect(await rule("SELECT count(*) FROM students WHERE email LIKE 'a%'")).toBe("hidden_column");
    expect(await rule("SELECT * FROM students")).toBe("star");
    expect(await rule("SELECT s.* FROM students s")).toBe("star");
    expect(await rule("SELECT row_to_json(s) FROM students s")).toBe("function");
  });
  it("refuses functions outside the list, table functions, casts to system types and parameters", async () => {
    expect(await rule("SELECT pg_sleep(10)")).toBe("function");
    expect(await rule("SELECT count(*) FROM students WHERE pg_read_file('/etc/passwd') IS NOT NULL")).toBe("function");
    expect(await rule("SELECT n FROM generate_series(1, 10) n")).toBe("function");
    expect(await rule("SELECT current_setting('is_superuser')")).toBe("function");
    expect(await rule("SELECT public.count(*) FROM students")).toBe("function");
    expect(await rule("SELECT 'students'::regclass")).toBe("cast");
    expect(await rule("SELECT count(*) FROM students WHERE id = $1")).toBe("parameter");
  });
});

describe("suppress", () => {
  const result = {
    columns: [
      { name: "major", type: "text" },
      { name: "n", type: "integer" },
      { name: "avg_gpa", type: "number" },
    ],
    rows: [
      ["Biology", 120, 3.1],
      ["Music", 3, 2.2],
      ["Art", 0, null],
    ],
    truncated: false,
  };
  const aggs = [
    { name: "n", count: true },
    { name: "avg_gpa", count: false },
  ];
  it("blanks every figure in a row whose count is below k but keeps its label", () => {
    const { result: r, suppressed } = suppress(result, aggs, 5);
    expect(suppressed).toBe(1);
    expect(r.rows).toEqual([
      ["Biology", 120, 3.1],
      ["Music", null, null],
      ["Art", 0, null],
    ]);
  });
  it("does nothing when turned off or when there is no count", () => {
    expect(suppress(result, aggs, 0).suppressed).toBe(0);
    expect(suppress(result, [{ name: "avg_gpa", count: false }], 5).suppressed).toBe(0);
  });
});
