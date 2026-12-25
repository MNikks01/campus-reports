import Link from "next/link";
import { apiGet, configured, QuestionListSchema, type Question } from "@/lib/api";
import { when, WRITTEN_BY } from "@/lib/format";
import { Badge, Empty, NeedsKey, Table, Td } from "../ui";

export const metadata = { title: "History" };

const OUTCOME: Record<Question["outcome"], { tone: "good" | "bad" | "warn" | "neutral"; text: string }> = {
  answered: { tone: "good", text: "Answered" },
  refused: { tone: "bad", text: "Refused" },
  failed: { tone: "warn", text: "Failed" },
  unanswerable: { tone: "neutral", text: "Not answerable" },
};

/** Every question and query, answered or not: who looked at what. */
export default async function History({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  if (!configured()) return <NeedsKey />;
  const q = await searchParams;
  const before = /^\d{1,15}$/.test(q.before ?? "") ? `&before=${q.before}` : "";
  const list = await apiGet(`/v1/questions?limit=50${before}`, QuestionListSchema);
  const items = list?.items ?? [];
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">History</h1>
      <Table
        head={["When", "Question", "Outcome", "SQL by", "Rows"]}
        {...(items.length ? {} : { empty: <Empty cols={5}>Nothing asked yet.</Empty> })}
      >
        {items.map((i) => (
          <tr key={i.id}>
            <Td className="whitespace-nowrap text-xs">{when(i.createdAt)}</Td>
            <Td className="min-w-64 break-words">
              {i.question ?? <code className="text-xs">{i.sql}</code>}
              {i.reason ? <span className="block text-xs text-zinc-600 dark:text-zinc-400">{i.reason}</span> : null}
            </Td>
            <Td>
              <Badge tone={OUTCOME[i.outcome].tone}>{OUTCOME[i.outcome].text}</Badge>
            </Td>
            <Td className="whitespace-nowrap text-xs">{WRITTEN_BY[i.writtenBy]}</Td>
            <Td className="text-right tabular-nums">{i.rowCount ?? "–"}</Td>
          </tr>
        ))}
      </Table>
      {list?.next ? (
        <Link href={`/history?before=${list.next}`} className="text-sm underline">
          Older
        </Link>
      ) : null}
    </div>
  );
}
