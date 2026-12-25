"use client";

import { useActionState, useState } from "react";
import { button, input, quiet } from "@/lib/styles";
import { ask, saveReport, type AskState, type FormState } from "./actions";
import { AnswerView } from "./answer";

const EXAMPLES = [
  "How many students by major?",
  "Average GPA by cohort year for first-gen students",
  "Average credits earned by college",
  "How many Pell eligible students are there?",
];

/** The question box, the answer below it, and a form to keep the answer as a report. */
export function AskForm({ sourceId }: { sourceId: number }) {
  const [state, action, pending] = useActionState(ask, { error: null } satisfies AskState);
  // React resets a form once its action returns, so the question is kept here.
  const [question, setQuestion] = useState("");
  return (
    <div className="space-y-6">
      <form action={action} className="space-y-3">
        <input type="hidden" name="sourceId" value={sourceId} />
        <label className="flex flex-col gap-1 text-sm font-medium">
          Ask about your students, courses and enrollments
          <textarea
            name="question"
            required
            maxLength={500}
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value.replace(/\n/g, " "))}
            className={`${input} w-full text-base`}
            placeholder="How many students by major?"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button disabled={pending} className={button}>
            {pending ? "Asking…" : "Ask"}
          </button>
          {EXAMPLES.map((q) => (
            <button key={q} type="button" className={quiet} onClick={() => setQuestion(q)}>
              {q}
            </button>
          ))}
        </div>
      </form>
      {state.error ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300"
        >
          <p>{state.error}</p>
          {state.sql ? <pre className="overflow-x-auto text-xs whitespace-pre-wrap">{state.sql}</pre> : null}
        </div>
      ) : null}
      {state.answer ? (
        <>
          <AnswerView a={state.answer} />
          <SaveReport answer={state.answer} question={state.question ?? ""} sourceId={sourceId} />
        </>
      ) : null}
    </div>
  );
}

function SaveReport({ answer, question, sourceId }: { answer: NonNullable<AskState["answer"]>; question: string; sourceId: number }) {
  const [state, action, pending] = useActionState(saveReport, { error: null } satisfies FormState);
  const [title, setTitle] = useState(answer.title);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
      <input type="hidden" name="sourceId" value={sourceId} />
      <input type="hidden" name="question" value={question} />
      <input type="hidden" name="sql" value={answer.sql} />
      <input type="hidden" name="chart" value={JSON.stringify(answer.chart)} />
      <label className="flex flex-col gap-1 text-sm">
        Report title
        <input name="title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={`${input} w-72`} />
      </label>
      <button disabled={pending} className={button}>
        {pending ? "Saving…" : "Save as report"}
      </button>
      {state.error ? <p className="text-sm text-red-700 dark:text-red-400">{state.error}</p> : null}
    </form>
  );
}
