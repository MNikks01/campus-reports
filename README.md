# Campus Reports

A university administrator asks a question in plain words, such as "Average GPA by cohort year for first-gen students", and gets a chart and a table from the institution's own student database, without waiting for IT. Claude writes the SQL (or a keyword planner does, without a key). Every query is then checked by the real Postgres parser before it reaches the database. Columns marked as hidden can never be read, small groups are blanked so a report cannot single out a few students, and every question is recorded. An answer can be saved as a report and run again on fresh data.

![campus-reports demo](docs/demo.gif)

## Features

- **Connectors:** a source is a read-only Postgres connection, such as an SIS replica, on a host listed in `SOURCE_HOSTS`. When it is added, the API connects once and refuses a role that can write, own tables, create, or administer. Then it reads the tables and columns the role may select. The connection string is encrypted at rest and never returned.
- **Plain-English questions:** Claude gets the table list with hidden columns left out, and returns SQL, a title, a chart type and the assumptions it made, as structured output. If the guard or Postgres refuses that SQL, Claude gets the error and one chance to rewrite it. Without a key, or when Claude is down, a keyword planner answers one-table counts, averages, medians and totals, grouped "by" a column and filtered by yes/no columns ("first-gen students").
- **The guard:** the query must be a single `SELECT`, with no writes in a `WITH`, no `INTO` and no `FOR UPDATE`. It may only read tables in the source's schema, with no `*` and no hidden columns, by any alias. It may only call listed functions (aggregates, windows, maths, text and dates), with no table functions, no casts to `reg*` or `pg_*` types and no parameters. It then runs as `SELECT * FROM (...) LIMIT n` inside `BEGIN READ ONLY`, with `search_path` set to that schema and a statement timeout.
- **Small-group suppression:** with a minimum group size (5 by default), every report must carry a `count(*)`. In a row whose count is below the minimum, every figure is blanked and the answer says how many rows were hidden.
- **Saved reports:** a title, the question, the SQL and the chart. The guard checks a report when it is saved and again on every run, so a column hidden later stops the report.
- **History:** every question and query is recorded, answered or not: what was asked, the SQL, who wrote it, the outcome and the row count.

| Method      | Path                              | What it does                                                                                                  |
| ----------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| GET, POST   | `/v1/sources`                     | List sources, or connect one: `{ name, url, schema, hiddenColumns, minCellSize }` (accepts `Idempotency-Key`) |
| GET, PUT    | `/v1/sources/:id`                 | A source with its tables; change hidden columns or the minimum group size                                     |
| POST        | `/v1/sources/:id/refresh`         | Read the tables again                                                                                         |
| POST        | `/v1/sources/:id/ask`             | `{ question }` or `{ sql }`: an answer with columns, rows, chart, assumptions, and the SQL                    |
| GET         | `/v1/questions`                   | The history, newest first, with a `before` cursor                                                             |
| GET, POST   | `/v1/reports`                     | Saved reports, or save one (accepts `Idempotency-Key`)                                                        |
| GET, DELETE | `/v1/reports/:id`                 | A report                                                                                                      |
| POST        | `/v1/reports/:id/run`             | Run it on the current data                                                                                    |
| GET         | `/healthz`, `/readyz`, `/metrics` | Liveness, readiness, Prometheus                                                                               |

Every `/v1` route needs `Authorization: Bearer <key>`, and each key sees only its own sources, questions and reports. A refused or unanswerable question is a 422 with `outcome` and the SQL. A source that cannot be reached gives a 503.

**Frontend:** built, because the product is for administrators who will not call an API. They need to see the chart, check the SQL and the assumptions, and save what they want to keep. Pages: Ask (question box, examples, the tables they can ask about, the answer and "save as report"), Reports, a report (run on open), and History.

## Run

```bash
cp .env.example .env    # set POSTGRES_PASSWORD and SOURCE_ENCRYPTION_KEY (openssl rand -base64 32)
docker compose --profile demo up -d --build --wait   # postgres, a made-up campus database, api on :3000, web on :3001
docker compose exec api node dist/keys.js web        # prints an API key once: put it in .env as WEB_API_KEY
curl -X POST localhost:3000/v1/sources -H "authorization: Bearer $WEB_API_KEY" -H 'content-type: application/json' \
  -d '{"name":"Demo campus SIS","url":"postgres://reporter:reporter@campus-db:5432/campus","schema":"sis","hiddenColumns":["students.email"]}'
docker compose up -d --wait web
scripts/smoke.sh http://localhost:3000 "$(docker compose exec -T api node dist/keys.js smoke)" postgres://reporter:reporter@campus-db:5432/campus
```

`demo/campus.sql` makes 12,000 students, 60 courses and about 99,000 enrollments, all generated, and a read-only `reporter` role. For real data, create a role with only `USAGE` on the schema and `SELECT` on its tables, put the host in `SOURCE_HOSTS`, and connect it the same way. Set `ANTHROPIC_API_KEY` in `.env` to have Claude write the SQL. Development needs Node 24, pnpm 12 and Docker:

```bash
pnpm install && pnpm lint && pnpm typecheck && pnpm build
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm test  # integration tests skip without it
cd apps/web && pnpm e2e                                                      # Playwright, against the running stack
```

## Tech

```
apps/api/   Express 5: TypeScript (ESM, strict), Postgres 17 via pg, libpg-query (the Postgres parser), zod, pino, prom-client, Sentry, Anthropic SDK
  src/modules/guard/     sql.ts (the guard, on the parse tree), suppress.ts (small groups)
  src/modules/sources/   connector.ts (role check, schema reading, read-only runs), repository, routes
  src/modules/ask/       claude.ts, planner.ts (keyword planner), service.ts (plan, check, run, one rewrite, record), repository, routes
  src/modules/auth/, health/
apps/web/   Next.js 16 (App Router, React 19, Tailwind 4), server-rendered; the chart is SVG drawn on the server; writes via server actions
demo/campus.sql  the made-up student information system
ops/prometheus/  scrape config, p95/p99 recording rules, alerts
scripts/    smoke.sh, backup.sh, restore.sh, backup-restore-test.sh
```

**Type safety:** TypeScript strict with `noUncheckedIndexedAccess`, and typescript-eslint's type-checked rules. Every SQL query has a typed row. The guard walks the parser's JSON tree with type guards instead of casts. zod validates env, requests, Claude's answers and every API response the web app reads.

**Operations:**

- **No queue:** a question runs inside its request. The source's statement timeout (5 s by default) and `MAX_ROWS` bound it, and a per-key rate limit bounds how many there are.
- **Source connections:** a pool of at most 3 connections per source and API process, created on first use and dropped when the source is refreshed. A source that is down gives a 503 and sets `dependency_up{dependency="source"}` to 0.
- **Failures:** Claude is retried by the SDK (2 retries). If it still fails, the keyword planner answers. A rewrite happens at most once, so a question costs at most two model calls.
- **Database pool:** `DB_POOL_MAX` is 10 per API process. Keep replicas × 10 below Postgres `max_connections` (100 by default, so up to 9 replicas). On each source database, plan for replicas × 3 connections per source.
- **Shutdown:** SIGTERM fails readiness, drains requests, closes source pools, then the app pool, under `SHUTDOWN_TIMEOUT_MS`. `docker compose stop` exits 0 for the api and web.
- **What to watch:** `ops/prometheus/alerts.yml` has 9 rules:
  - the API down, the 5xx rate and p99 latency
  - readiness and any failing dependency
  - a source unreachable, and slow source queries
  - a spike in refused questions
  - failing Claude calls

  There is no worker or queue, so those alerts do not apply. `docker compose --profile monitoring up` starts Prometheus on :9090. Errors go to Sentry when `SENTRY_DSN` is set.

- **Rollback:** images are tagged with the git SHA, so a rollback redeploys the previous tag. Migrations only add (expand, then contract in a later release), so the previous image still runs.
- **Backups:** `backup.sh` and `restore.sh` use `pg_dump` and `pg_restore` on the app database (sources, history, reports). `backup-restore-test.sh` restores into a scratch database and compares row counts. Source databases are the institution's to back up.

**Security:** student records are FERPA data. The product reads them only through a role that cannot write, keeps no copy of any row, and stores only questions, SQL and row counts. The guard is the first lock and the read-only transaction is the second: a test runs `nextval()` through a role that could write, and Postgres refuses it. Queries use the extended protocol, which takes one statement only. Names, emails and dates of birth are hidden in the demo; hidden columns are never shown to Claude and cannot be selected, filtered or joined on. Only `sslmode` may be set in a source URL, because `options` could switch off read-only mode. Sources are limited to `SOURCE_HOSTS`, so a key cannot point the API at internal services. Questions are data to Claude: it is told so, and the tags around them are escaped. API keys are random, stored as SHA-256 hashes and shown once. Rate limits apply per IP, and per key for questions, report runs and connecting sources. Bodies are capped at 16 kB. CORS allows only `CORS_ORIGINS` (none by default). Credential headers stay out of the logs, and clients never see 5xx details. Containers run as non-root, read-only, with all capabilities dropped.

**Measured** (API on the host, Postgres in Docker, MacBook, k6 for 45 s): the demo campus database as the source, and 200,000 questions and 2,000 reports in the app database. 20 admins asked questions, ran a saved report and paged through the history and reports, while 5 hostile queries a second were sent. That is 53,813 requests at 1,193 req/s with 0 failures, and every hostile query was refused. p95 was 56 ms for a question, 57 ms for a report run, 4 ms for a page of history or reports, and 26 ms for a refused query. The history and report pages are index scans under 1.5 ms.

## Tradeoffs

- **Postgres sources only.** Straia connects SIS, LMS and CRM systems; this connects any of them that can be read through Postgres, such as a replica or a warehouse with a Postgres interface. Banner (Oracle), Canvas and Slate APIs are out.
- **Claude was tested against a stand-in only** (no API key here). The prompt, escaping, the rewrite and the fallback are covered by tests, but the quality of real SQL is not. The keyword planner handles one table, one grouping and yes/no filters; joins, rates and comparisons need Claude or SQL.
- **The guard is an allowlist and is strict on purpose.** A hidden column's name is blocked in every table, and a report must carry a top-level `count(*)` while suppression is on, even when the count sits in a subquery.
- **Suppression blanks small rows only.** It does not stop differencing, where two reports are subtracted to reveal a small group. A data office would add complementary suppression or noise.
- **No sign-in per person:** a key is per team, and history records the key, not the person. Real use needs accounts and roles, for example advisors who see only their own caseload.
- **No dashboards, sharing, scheduling or exports.** The suggested pgvector and Redis/BullMQ were not used: nothing is searched by meaning, and questions run inside the request.
