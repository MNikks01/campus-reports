import type { Answer } from "@/lib/api";
import { cell } from "@/lib/format";

const W = 720;
const H = 300;
const PAD = { top: 16, right: 16, bottom: 84, left: 56 };

/** A round step (1, 2, 2.5 or 5 times a power of ten) that splits the range into about four parts. */
const niceStep = (range: number) => {
  const raw = range / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= raw) ?? 10) * p;
};

/** The answer's chart, drawn on the server as SVG: one series, so one colour and no legend. The table below is the text view. */
export function AnswerChart({ a }: { a: Answer }) {
  const x = a.columns.findIndex((c) => c.name === a.chart.x);
  const y = a.columns.findIndex((c) => c.name === a.chart.y);
  if (a.chart.type === "number") {
    const v = a.rows[0]?.[y >= 0 ? y : 0];
    return (
      <p className="text-5xl font-semibold tabular-nums" aria-label={a.title}>
        {v === undefined ? "–" : cell(v)}
      </p>
    );
  }
  const xName = a.chart.x ?? undefined;
  const points = a.rows.flatMap((r) =>
    x >= 0 && y >= 0 && typeof r[y] === "number" ? [{ label: cell(r[x] ?? null, xName), value: r[y] }] : [],
  );
  if (a.chart.type === "table" || points.length === 0) return null;
  const values = points.map((p) => p.value);
  // Bars start at zero; a line only needs to show the change, so it spans the data with a little room.
  const span = Math.max(...values) - Math.min(...values) || Math.abs(values[0]!) || 1;
  const rawLo = a.chart.type === "bar" ? Math.min(0, ...values) : Math.min(...values) - span * 0.2;
  const rawHi = a.chart.type === "bar" ? Math.max(0, ...values) || 1 : Math.max(...values) + span * 0.2;
  const step = niceStep(rawHi - rawLo);
  const lo = Math.floor(rawLo / step) * step;
  const hi = Math.ceil(rawHi / step) * step;
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const sy = (v: number) => PAD.top + ih - ((v - lo) / (hi - lo)) * ih;
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const decimals = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step)));
  const slot = iw / points.length;
  const showLabel = (i: number) => points.length <= 16 || i % Math.ceil(points.length / 16) === 0;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`${a.title}, as a ${a.chart.type} chart`}
      className="w-full max-w-3xl text-zinc-500"
    >
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PAD.left} x2={W - PAD.right} y1={sy(t)} y2={sy(t)} stroke="currentColor" strokeOpacity={0.2} />
          <text x={PAD.left - 8} y={sy(t) + 4} textAnchor="end" fontSize={11} fill="currentColor">
            {t.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}
          </text>
        </g>
      ))}
      {a.chart.type === "bar" ? (
        points.map((p, i) => {
          const bw = Math.max(2, slot - 6);
          const top = sy(p.value);
          return (
            <rect
              key={i}
              x={PAD.left + i * slot + 3}
              y={top}
              width={bw}
              height={PAD.top + ih - top}
              rx={3}
              className="fill-indigo-600 dark:fill-indigo-400"
            >
              <title>{`${p.label}: ${cell(p.value)}`}</title>
            </rect>
          );
        })
      ) : (
        <>
          <polyline
            fill="none"
            strokeWidth={2}
            className="stroke-indigo-600 dark:stroke-indigo-400"
            points={points.map((p, i) => `${PAD.left + i * slot + slot / 2},${sy(p.value)}`).join(" ")}
          />
          {points.map((p, i) => (
            <circle key={i} cx={PAD.left + i * slot + slot / 2} cy={sy(p.value)} r={4} className="fill-indigo-600 dark:fill-indigo-400">
              <title>{`${p.label}: ${cell(p.value)}`}</title>
            </circle>
          ))}
        </>
      )}
      {points.map((p, i) =>
        showLabel(i) ? (
          <text
            key={i}
            x={PAD.left + i * slot + slot / 2}
            y={H - PAD.bottom + 14}
            fontSize={11}
            fill="currentColor"
            textAnchor="end"
            transform={`rotate(-35 ${PAD.left + i * slot + slot / 2} ${H - PAD.bottom + 14})`}
          >
            {p.label.length > 16 ? `${p.label.slice(0, 15)}…` : p.label}
          </text>
        ) : null,
      )}
    </svg>
  );
}
