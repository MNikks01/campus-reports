-- Load-test data for a scratch app database, after migrations. The key is cr_load_test_key.
-- Source 1 is a placeholder that only owns the seeded history; k6 connects the real source in setup().
INSERT INTO api_keys (name, key_hash) VALUES ('load', encode(sha256('cr_load_test_key'), 'hex'));
INSERT INTO sources (api_key_id, name, url_enc, host, schema_name, tables) VALUES (1, 'Seeded history', 'v1.x.x.x', '127.0.0.1', 'sis', '[]');
INSERT INTO questions (api_key_id, source_id, question, sql, written_by, outcome, reason, row_count, duration_ms, created_at)
SELECT 1, 1, 'How many students by major?', 'SELECT major, count(*) AS n FROM students GROUP BY 1', (ARRAY['claude', 'rules', 'person'])[1 + i % 3],
  (ARRAY['answered', 'answered', 'answered', 'refused', 'unanswerable'])[1 + i % 5], NULL, 16, 12, now() - (i || ' seconds')::interval
FROM generate_series(1, 200000) i;
INSERT INTO reports (api_key_id, source_id, title, sql, chart)
SELECT 1, 1, 'Seeded report ' || i, 'SELECT major, count(*) AS n FROM students GROUP BY 1', '{"type":"bar","x":"major","y":"n"}' FROM generate_series(1, 2000) i;
ANALYZE;
