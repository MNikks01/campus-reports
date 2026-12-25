import { notFound } from "next/navigation";
import { AnswerSchema, apiGet, apiPost, configured, Id, ReportSchema } from "@/lib/api";
import { quiet } from "@/lib/styles";
import { deleteReport } from "../../actions";
import { AnswerView } from "../../answer";
import { NeedsKey } from "../../ui";

export const metadata = { title: "Report" };

/** Opening a report runs it on the current data; the run is recorded like any question. */
export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  if (!configured()) return <NeedsKey />;
  const id = Id.safeParse((await params).id);
  if (!id.success) notFound();
  const report = await apiGet(`/v1/reports/${id.data}`, ReportSchema);
  if (!report) notFound();
  const run = await apiPost(`/v1/reports/${id.data}/run`, {});
  return (
    <div className="space-y-6">
      {report.question ? <p className="text-sm text-zinc-600 dark:text-zinc-400">“{report.question}”</p> : null}
      {run.ok ? (
        <AnswerView a={AnswerSchema.parse(run.data)} from="Saved report, run just now" />
      ) : (
        <div role="alert" className="space-y-2">
          <h1 className="text-xl font-semibold">{report.title}</h1>
          <p className="text-sm text-red-700 dark:text-red-400">This report could not run: {run.error}</p>
        </div>
      )}
      <form action={deleteReport}>
        <input type="hidden" name="id" value={report.id} />
        <button className={quiet}>Delete report</button>
      </form>
    </div>
  );
}
