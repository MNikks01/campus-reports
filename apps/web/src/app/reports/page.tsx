import Link from "next/link";
import { apiGet, configured, ReportListSchema } from "@/lib/api";
import { when } from "@/lib/format";
import { Empty, NeedsKey, Table, Td } from "../ui";

export const metadata = { title: "Reports" };

export default async function Reports({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  if (!configured()) return <NeedsKey />;
  const q = await searchParams;
  const before = /^\d{1,15}$/.test(q.before ?? "") ? `&before=${q.before}` : "";
  const list = await apiGet(`/v1/reports?limit=25${before}`, ReportListSchema);
  const items = list?.items ?? [];
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Saved reports</h1>
      <Table
        head={["Report", "Question", "Last run"]}
        {...(items.length ? {} : { empty: <Empty cols={3}>No reports yet. Ask a question and save the answer.</Empty> })}
      >
        {items.map((r) => (
          <tr key={r.id}>
            <Td className="font-medium">
              <Link href={`/reports/${r.id}`} className="underline-offset-2 hover:underline">
                {r.title}
              </Link>
            </Td>
            <Td className="text-zinc-600 dark:text-zinc-400">{r.question ?? "SQL"}</Td>
            <Td className="whitespace-nowrap text-xs">{r.lastRunAt ? when(r.lastRunAt) : "Never"}</Td>
          </tr>
        ))}
      </Table>
      {list?.next ? (
        <Link href={`/reports?before=${list.next}`} className="text-sm underline">
          Older reports
        </Link>
      ) : null}
    </div>
  );
}
