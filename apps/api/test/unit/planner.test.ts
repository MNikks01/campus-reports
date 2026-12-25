import { describe, expect, it } from "vitest";
import { planByRules } from "../../src/modules/ask/planner.js";
import type { Table } from "../../src/modules/sources/connector.js";

const tables: Table[] = [
  {
    name: "students",
    rows: 12000,
    columns: [
      { name: "id", type: "integer" },
      { name: "major", type: "text" },
      { name: "cohort_year", type: "integer" },
      { name: "gpa", type: "numeric" },
      { name: "first_gen", type: "boolean" },
      { name: "pell_eligible", type: "boolean" },
    ],
  },
  { name: "courses", rows: 60, columns: [{ name: "department", type: "text" }] },
];

describe("planByRules", () => {
  it("counts by a column, biggest first", () => {
    expect(planByRules("How many students by major?", tables)).toEqual({
      sql: 'SELECT "major", count(*) AS "n" FROM "students" GROUP BY 1 ORDER BY "n" DESC LIMIT 50',
      title: "Students by major",
      chart: { type: "bar", x: "major", y: "n" },
      assumptions: [],
    });
  });
  it("averages a number over time for a flagged group", () => {
    const p = planByRules("Average GPA by cohort year for first-gen students", tables)!;
    expect(p.sql).toBe(
      'SELECT "cohort_year", round(avg("gpa")::numeric, 2) AS "average_gpa", count(*) AS "n" FROM "students" WHERE "first_gen" GROUP BY 1 ORDER BY 1 LIMIT 50',
    );
    expect(p.chart).toEqual({ type: "line", x: "cohort_year", y: "average_gpa" });
    expect(p.title).toBe("Average GPA by cohort year (first gen)");
    expect(p.assumptions).toEqual(["Only rows where first_gen is true."]);
  });
  it("gives a single number with no grouping", () => {
    const p = planByRules("How many Pell eligible students are there?", tables)!;
    expect(p.sql).toBe('SELECT count(*) AS "n" FROM "students" WHERE "pell_eligible"');
    expect(p.chart.type).toBe("number");
  });
  it("finds the table from the columns when the question does not name it", () => {
    const p = planByRules("Average GPA by major", tables)!;
    expect(p.sql).toBe(
      'SELECT "major", round(avg("gpa")::numeric, 2) AS "average_gpa", count(*) AS "n" FROM "students" GROUP BY 1 ORDER BY "average_gpa" DESC LIMIT 50',
    );
    expect(planByRules("Count by department", tables)?.sql).toContain('FROM "courses"');
  });
  it("gives up rather than guess", () => {
    expect(planByRules("What is the weather?", tables)).toBeNull();
    expect(planByRules("How many students by favourite colour?", tables)).toBeNull();
    expect(planByRules("Median salary of students", tables)).toBeNull();
  });
});
