"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AnswerSchema, apiDelete, apiPost, ChartSchema, Id, type Answer } from "@/lib/api";

export type AskState = { error: string | null; sql?: string | null; answer?: Answer; question?: string; sourceId?: number };
export type FormState = { error: string | null };

const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
};
const Refused = z.object({ sql: z.string().nullable().optional() });

export async function ask(_prev: AskState, form: FormData): Promise<AskState> {
  const sourceId = Id.parse(field(form, "sourceId"));
  const question = field(form, "question");
  const res = await apiPost(`/v1/sources/${sourceId}/ask`, { question });
  revalidatePath("/history");
  if (!res.ok) return { error: res.error, sql: Refused.safeParse(res.body).data?.sql ?? null, question, sourceId };
  return { error: null, answer: AnswerSchema.parse(res.data), question, sourceId };
}

export async function saveReport(_prev: FormState, form: FormData): Promise<FormState> {
  const res = await apiPost("/v1/reports", {
    sourceId: Id.parse(field(form, "sourceId")),
    title: field(form, "title"),
    question: field(form, "question") || null,
    sql: field(form, "sql"),
    chart: ChartSchema.parse(JSON.parse(field(form, "chart"))),
  });
  if (!res.ok) return { error: res.error };
  revalidatePath("/reports");
  redirect(`/reports/${z.object({ id: Id }).parse(res.data).id}`);
}

export async function deleteReport(form: FormData): Promise<void> {
  await apiDelete(`/v1/reports/${Id.parse(field(form, "id"))}`);
  revalidatePath("/reports");
  redirect("/reports");
}
