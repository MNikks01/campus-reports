import type { Answer } from "@/lib/api";
import { cell, WRITTEN_BY } from "@/lib/format";
import { AnswerChart } from "./chart";
import { Table, Td } from "./ui";

/** One answer: chart, the plain-words caveats, the rows, and the SQL that produced them. */
export function AnswerView({ a, from }: { a: Answer; from?: string }) {
  return (
    <section aria-label="Answer" className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">{a.title}</h2>
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          {from ?? `SQL written by ${WRITTEN_BY[a.writtenBy]}`} · {a.rows.length.toLocaleString("en-US")} rows · {a.durationMs} ms
        </p>
      </div>
      <AnswerChart a={a} />
      {a.assumptions.length || a.suppressed || a.truncated ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-700 dark:text-zinc-300">
          {a.assumptions.map((s) => (
            <li key={s}>{s}</li>
          ))}
          {a.suppressed ? (
            <li>
              {a.suppressed === 1 ? "1 group is" : `${a.suppressed} groups are`} too small to show, so{" "}
              {a.suppressed === 1 ? "its figures are" : "their figures are"} blank.
            </li>
          ) : null}
          {a.truncated ? <li>Only the first {a.rows.length.toLocaleString("en-US")} rows are shown.</li> : null}
        </ul>
      ) : null}
      <Table head={a.columns.map((c) => c.name)}>
        {a.rows.map((r, i) => (
          <tr key={i}>
            {r.map((v, j) => (
              <Td key={j} className={typeof v === "number" ? "text-right tabular-nums" : ""}>
                {cell(v, a.columns[j]?.name)}
              </Td>
            ))}
          </tr>
        ))}
      </Table>
      <details className="text-sm">
        <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">SQL</summary>
        <pre className="mt-2 overflow-x-auto rounded-md bg-zinc-100 p-3 text-xs whitespace-pre-wrap dark:bg-zinc-900">{a.sql}</pre>
      </details>
    </section>
  );
}
