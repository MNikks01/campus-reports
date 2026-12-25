import type pg from "pg";
import type { Logger } from "pino";
import type { Config } from "./config.js";
import { bearerAuth, createBaseApp, finish, perMinute } from "./lib/http.js";
import { idempotency } from "./lib/idempotency.js";
import { createMetrics, type Metrics } from "./lib/metrics.js";
import { ClaudeLlm, noLlm, type Llm } from "./modules/ask/claude.js";
import { AskRepository } from "./modules/ask/repository.js";
import { askRoutes } from "./modules/ask/routes.js";
import { AskService } from "./modules/ask/service.js";
import { ApiKeyRepository } from "./modules/auth/repository.js";
import { healthRoutes } from "./modules/health/routes.js";
import { SourceConnections } from "./modules/sources/connector.js";
import { SourceRepository } from "./modules/sources/repository.js";
import { sourceRoutes } from "./modules/sources/routes.js";

export interface AppDeps {
  config: Config;
  pool: pg.Pool;
  log: Logger;
  connections?: SourceConnections;
  llm?: Llm;
  metrics?: Metrics;
  /** True once shutdown has begun, so readiness fails while in-flight requests drain. */
  isShuttingDown?: () => boolean;
}

export const llmFrom = (c: Config): Llm =>
  c.ANTHROPIC_API_KEY ? new ClaudeLlm(c.ANTHROPIC_API_KEY, c.MODEL, c.LLM_TIMEOUT_MS, c.ANTHROPIC_BASE_URL) : noLlm;
export const connectionsFrom = (c: Config, log: Logger) =>
  new SourceConnections({ statementTimeoutMs: c.SOURCE_STATEMENT_TIMEOUT_MS, connectTimeoutMs: c.SOURCE_CONNECT_TIMEOUT_MS }, log);

/** Composition root: wires modules together. HTTP lives in routes, logic in services, SQL in repositories. */
export function buildApp({
  config,
  pool,
  log,
  connections = connectionsFrom(config, log),
  llm = llmFrom(config),
  metrics = createMetrics(),
  isShuttingDown = () => false,
}: AppDeps) {
  const app = createBaseApp({
    logLevel: config.LOG_LEVEL,
    trustProxy: config.TRUST_PROXY,
    corsOrigins: config.CORS_ORIGINS,
    httpDuration: metrics.httpDuration,
  });
  const keys = new ApiKeyRepository(pool);
  const authenticate = bearerAuth((k) => keys.findActiveId(k));
  const limit = perMinute(config.ASK_RATE_LIMIT_PER_MINUTE, (_req, res) => `key:${res.locals.apiKeyId}`);
  const idempotent = idempotency(pool);
  const sources = new SourceRepository(pool);
  const repo = new AskRepository(pool);
  const key = config.SOURCE_ENCRYPTION_KEY;
  const service = new AskService({ repo, connections, llm, metrics, log, key, maxRows: config.MAX_ROWS });

  app.use(healthRoutes({ metrics, isShuttingDown, ping: () => pool.query("SELECT 1") }));
  app.use(perMinute(config.RATE_LIMIT_PER_MINUTE));
  app.use(sourceRoutes({ repo: sources, connections, metrics, authenticate, limit, idempotent, key, hosts: config.SOURCE_HOSTS }));
  app.use(askRoutes({ service, repo, sources, authenticate, limit, idempotent }));
  return finish(app);
}
