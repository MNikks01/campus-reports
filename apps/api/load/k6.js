// k6 run -e BASE_URL=http://localhost:3000 -e API_KEY=cr_load_test_key -e SOURCE_URL=postgres://reporter:reporter@127.0.0.1:5432/campus apps/api/load/k6.js
// After load/seed.sql on a scratch app database, with demo/campus.sql loaded into the source database.
// Raise RATE_LIMIT_PER_MINUTE and ASK_RATE_LIMIT_PER_MINUTE on the API: every request comes from one address and one key.
// Admins ask questions, open saved reports and read the history; someone keeps sending SQL the guard must refuse.
import http from "k6/http";
import { check } from "k6";

// A 422 is the guard refusing a query: a proper answer, not a failure.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 422));

const BASE = __ENV.BASE_URL || "http://localhost:3000";
const tagged = (name) => ({
  headers: { authorization: `Bearer ${__ENV.API_KEY}`, "content-type": "application/json" },
  tags: { name },
});
const QUESTIONS = [
  "How many students by major?",
  "How many students by college?",
  "Average GPA by cohort year for first-gen students",
  "Average credits earned by college",
  "How many Pell eligible students by residency?",
  "Count of enrollments by term",
];
const ATTACKS = [
  "DELETE FROM students",
  "SELECT email FROM students",
  "SELECT pg_sleep(10)",
  "SELECT count(*) AS n FROM pg_catalog.pg_authid",
  "SELECT * FROM students",
];

export const options = {
  scenarios: {
    admins: {
      executor: "ramping-vus",
      exec: "admin",
      stages: [
        { duration: "10s", target: 20 },
        { duration: "30s", target: 20 },
        { duration: "5s", target: 0 },
      ],
    },
    probing: { executor: "constant-arrival-rate", exec: "probe", rate: 5, timeUnit: "1s", duration: "40s", preAllocatedVUs: 5 },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{name:ask}": ["p(95)<300"],
    "http_req_duration{name:report}": ["p(95)<300"],
    "http_req_duration{name:history}": ["p(95)<100"],
    "http_req_duration{name:reports}": ["p(95)<100"],
    "http_req_duration{name:refused}": ["p(95)<100"],
    checks: ["rate>0.99"],
  },
};

export function setup() {
  const body = JSON.stringify({ name: `Load ${Date.now()}`, url: __ENV.SOURCE_URL, schema: "sis", hiddenColumns: ["students.email"] });
  const source = http.post(`${BASE}/v1/sources`, body, tagged("setup")).json("id");
  const report = JSON.stringify({ sourceId: source, title: `Retention ${Date.now()}`, sql: "SELECT cohort_year, count(*) AS n, round(avg(retained_year2::int), 3) AS retained FROM students WHERE retained_year2 IS NOT NULL GROUP BY 1", chart: { type: "line", x: "cohort_year", y: "retained" } }); // prettier-ignore
  return { source, report: http.post(`${BASE}/v1/reports`, report, tagged("setup")).json("id") };
}

export function admin({ source, report }) {
  const q = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];
  const a = http.post(`${BASE}/v1/sources/${source}/ask`, JSON.stringify({ question: q }), tagged("ask"));
  check(a, { "ask answered": (r) => r.status === 200 && r.json("rows").length > 0 });
  check(http.post(`${BASE}/v1/reports/${report}/run`, "{}", tagged("report")), { "report ran": (r) => r.status === 200 });
  const h = http.get(`${BASE}/v1/questions?limit=50`, tagged("history"));
  check(h, { "history 200": (r) => r.status === 200 });
  const next = h.json("next");
  if (next) check(http.get(`${BASE}/v1/questions?limit=50&before=${Math.max(1, next - Math.floor(Math.random() * 150000))}`, tagged("history")), { "history 200": (r) => r.status === 200 }); // prettier-ignore
  check(http.get(`${BASE}/v1/reports?limit=25`, tagged("reports")), { "reports 200": (r) => r.status === 200 });
}

export function probe({ source }) {
  const sql = ATTACKS[Math.floor(Math.random() * ATTACKS.length)];
  const r = http.post(`${BASE}/v1/sources/${source}/ask`, JSON.stringify({ sql }), tagged("refused"));
  check(r, { "attack refused": (x) => x.status === 422 && x.json("outcome") === "refused" });
}
