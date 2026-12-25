import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";

/** Process, per-route latency, per-dependency health and question metrics. One registry per process. */
export function createMetrics() {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const httpDuration = new Histogram({
    name: "http_request_duration_seconds",
    help: "HTTP request duration",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  const dependencyUp = new Gauge({
    name: "dependency_up",
    help: "1 if the last call to the dependency succeeded",
    labelNames: ["dependency"],
    registers: [registry],
  });
  const dependencyLatency = new Histogram({
    name: "dependency_latency_seconds",
    help: "Latency of calls to a dependency",
    labelNames: ["dependency"],
    buckets: [0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 30],
    registers: [registry],
  });

  /** Times a call to a dependency and records whether it worked. answered: an error that is a proper answer, such as "not found". */
  async function track<T>(dependency: string, fn: () => Promise<T>, answered: (err: unknown) => boolean = () => false): Promise<T> {
    const end = dependencyLatency.startTimer({ dependency });
    try {
      const result = await fn();
      dependencyUp.set({ dependency }, 1);
      return result;
    } catch (err) {
      dependencyUp.set({ dependency }, answered(err) ? 1 : 0);
      throw err;
    } finally {
      end();
    }
  }

  const questions = new Counter({
    name: "questions_total",
    help: "Questions and queries by outcome (answered, refused, failed, unanswerable) and who wrote the SQL (claude, rules, person)",
    labelNames: ["outcome", "written_by"],
    registers: [registry],
  });
  const suppressedRows = new Counter({
    name: "suppressed_rows_total",
    help: "Result rows blanked for small groups",
    registers: [registry],
  });

  return { registry, httpDuration, track, questions, suppressedRows };
}

export type Metrics = ReturnType<typeof createMetrics>;
