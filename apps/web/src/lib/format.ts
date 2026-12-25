/** "2026-12-22T09:00:00Z" as "22 Dec 2026, 09:00" in UTC, so the server and the browser agree. */
export const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** Years, terms, ids and codes are labels, not quantities: no thousands separator. */
const isLabel = (column?: string) => column !== undefined && /year|term|code|(^|_)id$/i.test(column);

/** A result cell as text: whole numbers with separators, decimals as they came, blanks for suppressed or missing values. */
export const cell = (v: string | number | boolean | null, column?: string) =>
  v === null
    ? "–"
    : typeof v === "number"
      ? Number.isInteger(v) && !isLabel(column)
        ? v.toLocaleString("en-US")
        : String(v)
      : typeof v === "boolean"
        ? v
          ? "yes"
          : "no"
        : v;

export const WRITTEN_BY = { claude: "Claude", rules: "the keyword planner", person: "a person" } as const;

/** "students.email" as "email (students)". */
export const hiddenLabel = (h: string) => {
  const [t, c] = h.split(".");
  return `${c} (${t})`;
};
