import { describe, expect, it } from "vitest";
import { cell, hiddenLabel, when } from "@/lib/format";

describe("format", () => {
  it("shows cells the way a report reads", () => {
    expect(cell(12000)).toBe("12,000");
    expect(cell(3.14)).toBe("3.14");
    expect(cell(null)).toBe("–");
    expect(cell(true)).toBe("yes");
    expect(cell("Biology")).toBe("Biology");
    expect(cell(2024, "cohort_year")).toBe("2024");
    expect(cell(12000, "student_id")).toBe("12000");
  });
  it("names hidden columns and dates plainly", () => {
    expect(hiddenLabel("students.email")).toBe("email (students)");
    expect(when("2026-12-22T09:05:00Z")).toBe("22 Dec 2026, 09:05");
  });
});
