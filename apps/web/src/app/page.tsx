import { apiGet, configured, SourceListSchema } from "@/lib/api";
import { hiddenLabel } from "@/lib/format";
import { AskForm } from "./forms";
import { NeedsKey } from "./ui";

export default async function Ask({ searchParams }: { searchParams: Promise<{ source?: string }> }) {
  if (!configured()) return <NeedsKey />;
  const sources = (await apiGet("/v1/sources", SourceListSchema))?.items ?? [];
  const q = await searchParams;
  const source = sources.find((s) => String(s.id) === q.source) ?? sources[0];
  if (!source)
    return (
      <p className="text-zinc-600 dark:text-zinc-400">
        No data source yet. Connect a read-only Postgres role with <code>POST /v1/sources</code>; see the README.
      </p>
    );
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_16rem]">
      <div className="min-w-0 space-y-6">
        <h1 className="text-2xl font-semibold">Ask</h1>
        <AskForm key={source.id} sourceId={source.id} />
      </div>
      <aside className="space-y-4 text-sm">
        {sources.length > 1 ? (
          <nav aria-label="Sources" className="flex flex-col gap-1">
            {sources.map((s) => (
              <a
                key={s.id}
                href={`/?source=${s.id}`}
                aria-current={s.id === source.id ? "page" : undefined}
                className={s.id === source.id ? "font-semibold" : "underline"}
              >
                {s.name}
              </a>
            ))}
          </nav>
        ) : null}
        <div>
          <h2 className="font-semibold">{source.name}</h2>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Schema {source.schema}. Groups under {source.minCellSize} are hidden.
          </p>
        </div>
        <ul className="space-y-2">
          {source.tables.map((t) => (
            <li key={t.name}>
              <span className="font-medium">{t.name}</span>
              {t.rows !== null ? (
                <span className="text-xs text-zinc-600 dark:text-zinc-400"> · {t.rows.toLocaleString("en-US")} rows</span>
              ) : null}
              <p className="text-xs break-words text-zinc-600 dark:text-zinc-400">
                {t.columns
                  .map((c) => c.name)
                  .filter((c) => !source.hiddenColumns.includes(`${t.name}.${c}`))
                  .join(", ")}
              </p>
            </li>
          ))}
        </ul>
        {source.hiddenColumns.length ? (
          <p className="text-xs text-zinc-600 dark:text-zinc-400">Never shown: {source.hiddenColumns.map(hiddenLabel).join(", ")}.</p>
        ) : null}
      </aside>
    </div>
  );
}
