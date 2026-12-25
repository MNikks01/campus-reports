import type { Result } from "../sources/connector.js";
import type { Aggregate } from "./sql.js";

/**
 * Small-cell suppression: in a row whose count is below k (but above 0), every aggregate is blanked, so a report cannot
 * describe one or two students. Returns how many rows were changed.
 */
export function suppress(result: Result, aggregates: Aggregate[], k: number): { result: Result; suppressed: number } {
  if (k <= 0 || !aggregates.some((a) => a.count)) return { result, suppressed: 0 };
  const idx = (name: string) => result.columns.findIndex((c) => c.name === name);
  const counts = aggregates
    .filter((a) => a.count)
    .map((a) => idx(a.name))
    .filter((i) => i >= 0);
  const blank = aggregates.map((a) => idx(a.name)).filter((i) => i >= 0);
  let suppressed = 0;
  const rows = result.rows.map((row) => {
    const small = counts.some((i) => {
      const v = row[i];
      return typeof v === "number" && v > 0 && v < k;
    });
    if (!small) return row;
    suppressed++;
    return row.map((v, i) => (blank.includes(i) ? null : v));
  });
  return { result: { ...result, rows }, suppressed };
}
