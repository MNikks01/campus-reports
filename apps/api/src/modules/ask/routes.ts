import express, { Router, type RequestHandler, type Response } from "express";
import { IdParams } from "../../lib/params.js";
import type { SourceRepository } from "../sources/repository.js";
import type { AskRepository } from "./repository.js";
import { AskBody, ListQuery, ReportBody } from "./schemas.js";
import { AskError, type AskService } from "./service.js";

export interface AskDeps {
  service: AskService;
  repo: AskRepository;
  sources: SourceRepository;
  authenticate: RequestHandler;
  /** Per key: each question may call the model and runs a query on a source. */
  limit: RequestHandler;
  idempotent: RequestHandler;
}

const refused = (res: Response, err: unknown) => {
  if (!(err instanceof AskError)) throw err;
  res.status(err.status).json({ error: err.message, outcome: err.outcome, questionId: err.questionId, sql: err.sql });
};

/** Questions in plain words or SQL, the record of every question, and saved reports. */
export function askRoutes(d: AskDeps): Router {
  const router = Router();
  const json = express.json({ limit: "16kb" });

  router.post("/v1/sources/:id/ask", d.authenticate, d.limit, json, async (req, res) => {
    const source = await d.sources.get(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!source) return void res.status(404).json({ error: "Source not found" });
    const b = AskBody.parse(req.body);
    try {
      const answer =
        "question" in b
          ? await d.service.ask(res.locals.apiKeyId!, source, b.question)
          : await d.service.runSql(res.locals.apiKeyId!, source, b.sql, b.title ?? "Query", b.chart ?? { type: "table", x: null, y: null });
      res.json(answer);
    } catch (err) {
      refused(res, err);
    }
  });

  router.get("/v1/questions", d.authenticate, async (req, res) => {
    const q = ListQuery.parse(req.query);
    const items = await d.repo.questions(res.locals.apiKeyId!, q.limit, q.before);
    res.json({ items, next: items.length === q.limit ? items.at(-1)!.id : null });
  });

  router.post("/v1/reports", d.authenticate, json, d.idempotent, async (req, res) => {
    const b = ReportBody.parse(req.body);
    const source = await d.sources.get(res.locals.apiKeyId!, b.sourceId);
    if (!source) return void res.status(404).json({ error: "Source not found" });
    // A report is checked when it is saved, and again on every run in case the source changed.
    const v = await d.service.check(b.sql, source);
    if (!v.ok) return void res.status(422).json({ error: v.message, rule: v.rule });
    const saved = await d.repo.save(res.locals.apiKeyId!, b);
    if (saved === "taken") return void res.status(409).json({ error: "A report with that title exists" });
    res.status(201).json(saved);
  });

  router.get("/v1/reports", d.authenticate, async (req, res) => {
    const q = ListQuery.parse(req.query);
    const items = await d.repo.reports(res.locals.apiKeyId!, q.limit, q.before);
    res.json({ items, next: items.length === q.limit ? items.at(-1)!.id : null });
  });

  router.get("/v1/reports/:id", d.authenticate, async (req, res) => {
    const r = await d.repo.report(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!r) return void res.status(404).json({ error: "Report not found" });
    res.json(r);
  });

  router.delete("/v1/reports/:id", d.authenticate, async (req, res) => {
    if (!(await d.repo.remove(res.locals.apiKeyId!, IdParams.parse(req.params).id)))
      return void res.status(404).json({ error: "Report not found" });
    res.status(204).end();
  });

  router.post("/v1/reports/:id/run", d.authenticate, d.limit, async (req, res) => {
    const r = await d.repo.report(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!r) return void res.status(404).json({ error: "Report not found" });
    const source = await d.sources.get(res.locals.apiKeyId!, r.sourceId);
    if (!source) return void res.status(404).json({ error: "Source not found" });
    try {
      const answer = await d.service.runSql(res.locals.apiKeyId!, source, r.sql, r.title, r.chart, r.question);
      await d.repo.ran(r.id);
      res.json({ ...answer, reportId: r.id });
    } catch (err) {
      refused(res, err);
    }
  });
  return router;
}
