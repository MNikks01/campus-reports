CREATE TABLE api_keys (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  key_hash    char(64) NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

-- A read-only Postgres connection to an institution's data, such as an SIS replica.
CREATE TABLE sources (
  id               bigserial PRIMARY KEY,
  api_key_id       bigint NOT NULL REFERENCES api_keys(id),
  name             text NOT NULL,
  -- The connection string, encrypted with SOURCE_ENCRYPTION_KEY (AES-256-GCM).
  url_enc          text NOT NULL,
  host             text NOT NULL,
  schema_name      text NOT NULL,
  -- Columns no question may read, such as names, emails and dates of birth.
  hidden_columns   text[] NOT NULL DEFAULT '{}',
  -- Counts below this are shown as "fewer than N", so a report cannot single out a few students. 0 turns it off.
  min_cell_size    int NOT NULL DEFAULT 5 CHECK (min_cell_size BETWEEN 0 AND 100),
  -- Tables and columns as last read from the source.
  tables           jsonb NOT NULL,
  introspected_at  timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sources_name_idx ON sources (api_key_id, lower(name));

-- Every question and query, answered or refused: the record of who looked at what.
CREATE TABLE questions (
  id            bigserial PRIMARY KEY,
  api_key_id    bigint NOT NULL REFERENCES api_keys(id),
  source_id     bigint NOT NULL REFERENCES sources(id),
  question      text,
  sql           text,
  written_by    text NOT NULL CHECK (written_by IN ('claude', 'rules', 'person')),
  outcome       text NOT NULL CHECK (outcome IN ('answered', 'refused', 'failed', 'unanswerable')),
  reason        text,
  row_count     int,
  duration_ms   int,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX questions_list_idx ON questions (api_key_id, id DESC);

CREATE TABLE reports (
  id            bigserial PRIMARY KEY,
  api_key_id    bigint NOT NULL REFERENCES api_keys(id),
  source_id     bigint NOT NULL REFERENCES sources(id),
  title         text NOT NULL,
  question      text,
  sql           text NOT NULL,
  chart         jsonb NOT NULL,
  last_run_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX reports_title_idx ON reports (api_key_id, lower(title));
CREATE INDEX reports_list_idx ON reports (api_key_id, id DESC);

CREATE TABLE idempotency_keys (
  api_key_id    bigint NOT NULL REFERENCES api_keys(id),
  key           text NOT NULL,
  request_hash  char(64) NOT NULL,
  status_code   int,
  response      jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (api_key_id, key)
);
CREATE INDEX idempotency_keys_created_idx ON idempotency_keys (created_at);
