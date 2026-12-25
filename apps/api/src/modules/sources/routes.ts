import express, { Router, type RequestHandler } from "express";
import { decrypt, encrypt } from "../../lib/crypto.js";
import type { Metrics } from "../../lib/metrics.js";
import { IdParams } from "../../lib/params.js";
import { SourceError, type SourceConnections } from "./connector.js";
import type { Source, SourceRepository } from "./repository.js";
import { SourceBody, SourceUpdate } from "./schemas.js";

// The connection string never leaves the API.
export const view = (s: Source) => ({
  id: s.id,
  name: s.name,
  host: s.host,
  schema: s.schema,
  hiddenColumns: s.hiddenColumns,
  minCellSize: s.minCellSize,
  tables: s.tables,
  introspectedAt: s.introspectedAt,
  createdAt: s.createdAt,
});

export interface SourceDeps {
  repo: SourceRepository;
  connections: SourceConnections;
  metrics: Metrics;
  authenticate: RequestHandler;
  limit: RequestHandler;
  idempotent: RequestHandler;
  key: Buffer;
  hosts: string[];
}

/** Connectors: a read-only Postgres connection per source, checked and read when it is added or refreshed. */
export function sourceRoutes(d: SourceDeps): Router {
  const router = Router();
  const json = express.json({ limit: "16kb" });
  const body = SourceBody(d.hosts);
  const inspect = (url: string, schema: string) =>
    d.metrics.track(
      "source",
      () => d.connections.inspect(url, schema),
      (e) => e instanceof SourceError && e.kind === "query",
    );

  router.get(
    "/v1/sources",
    d.authenticate,
    async (_req, res) => void res.json({ items: (await d.repo.list(res.locals.apiKeyId!)).map(view) }),
  );

  router.post("/v1/sources", d.authenticate, d.limit, json, d.idempotent, async (req, res) => {
    const b = body.parse(req.body);
    let tables;
    try {
      tables = await inspect(b.url, b.schema);
    } catch (err) {
      if (err instanceof SourceError) return void res.status(422).json({ error: err.message });
      throw err;
    }
    const created = await d.repo.create(res.locals.apiKeyId!, {
      name: b.name,
      urlEnc: encrypt(b.url, d.key),
      host: new URL(b.url).hostname,
      schema: b.schema,
      hiddenColumns: b.hiddenColumns,
      minCellSize: b.minCellSize,
      tables,
    });
    if (created === "taken") return void res.status(409).json({ error: "A source with that name exists" });
    res.status(201).json(view(created));
  });

  router.get("/v1/sources/:id", d.authenticate, async (req, res) => {
    const s = await d.repo.get(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!s) return void res.status(404).json({ error: "Source not found" });
    res.json(view(s));
  });

  router.put("/v1/sources/:id", d.authenticate, json, async (req, res) => {
    const s = await d.repo.update(res.locals.apiKeyId!, IdParams.parse(req.params).id, SourceUpdate.parse(req.body));
    if (!s) return void res.status(404).json({ error: "Source not found" });
    res.json(view(s));
  });

  router.post("/v1/sources/:id/refresh", d.authenticate, d.limit, async (req, res) => {
    const s = await d.repo.get(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!s) return void res.status(404).json({ error: "Source not found" });
    try {
      const tables = await inspect(decrypt(s.urlEnc, d.key), s.schema);
      d.connections.forget(s.id);
      res.json(view((await d.repo.update(res.locals.apiKeyId!, s.id, { tables }))!));
    } catch (err) {
      if (err instanceof SourceError) return void res.status(422).json({ error: err.message });
      throw err;
    }
  });
  return router;
}
