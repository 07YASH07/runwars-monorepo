/**
 * Shared analytics pieces for the admin Dashboard and Analytics pages:
 * date-range state (kept in the URL so views are bookmarkable), the filter
 * row, a data hook, number formatting and an accessible chart wrapper.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';
import type { ChartData, ChartOptions } from 'chart.js';
import { Bar, Line } from 'react-chartjs-2';
import { Button, Notice, Spinner } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Legend);

// ── Palette (validated: dark mode, surface #162238, all-pairs CVD ΔE ≥ 9.4) ──
export const SERIES = ['#3987e5', '#d95926', '#199e70'] as const;
const GRID = 'rgba(148, 163, 184, 0.12)';
const AXIS_TEXT = '#94a3b8';

// ── Formatting ──────────────────────────────────────────────────────────────
const int = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
export const fmtInt = (n: number | null | undefined) => int.format(Number(n) || 0);
export const fmtKm = (m: number | null | undefined) => `${one.format((Number(m) || 0) / 1000)} km`;
export const fmtArea = (sqm: number | null | undefined) => {
  const v = Number(sqm) || 0;
  return v >= 100_000 ? `${one.format(v / 1_000_000)} km²` : `${int.format(v)} m²`;
};
export function fmtDelta(current: number, previous: number): { text: string; dir: 'up' | 'down' | 'flat' } {
  if (!previous) return current ? { text: 'new this period', dir: 'up' } : { text: 'no change', dir: 'flat' };
  const pct = ((current - previous) / previous) * 100;
  if (Math.abs(pct) < 0.5) return { text: 'no change', dir: 'flat' };
  return { text: `${pct > 0 ? '+' : ''}${one.format(pct)}%`, dir: pct > 0 ? 'up' : 'down' };
}

// ── Date range (URL state) ──────────────────────────────────────────────────
const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const todayUtc = () => isoDay(Date.now());

export const PRESETS = [
  { id: '7d', label: 'Last 7 days', days: 7 },
  { id: '30d', label: 'Last 30 days', days: 30 },
  { id: '90d', label: 'Last 90 days', days: 90 },
  { id: '365d', label: 'Last 12 months', days: 365 },
];

export interface RangeState {
  from: string;
  to: string;
  excludeTest: boolean;
  /** Query string for the API (from, to, exclude_test). */
  query: string;
}

export function useRange() {
  const [params, setParams] = useSearchParams();
  const to = params.get('to') || todayUtc();
  const from = params.get('from') || isoDay(Date.parse(to + 'T00:00:00Z') - 29 * DAY);
  const excludeTest = params.get('exclude_test') === '1';
  const range: RangeState = {
    from,
    to,
    excludeTest,
    query: `from=${from}&to=${to}${excludeTest ? '&exclude_test=1' : ''}`,
  };
  const update = (patch: Partial<{ from: string; to: string; excludeTest: boolean }>) => {
    const next = new URLSearchParams(params);
    if (patch.from !== undefined) next.set('from', patch.from);
    if (patch.to !== undefined) next.set('to', patch.to);
    if (patch.excludeTest !== undefined) {
      if (patch.excludeTest) next.set('exclude_test', '1');
      else next.delete('exclude_test');
    }
    setParams(next, { replace: true });
  };
  return { range, update };
}

export function RangeControls({ children }: { children?: ReactNode }) {
  const { range, update } = useRange();
  const today = todayUtc();
  const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / DAY) + 1;
  const activePreset = range.to === today ? PRESETS.find((p) => p.days === days)?.id : undefined;
  return (
    <div className="analytics-filters" role="group" aria-label="Date range and filters">
      <div className="filter-presets">
        {PRESETS.map((p) => (
          <Button
            key={p.id}
            variant="secondary"
            size="sm"
            aria-pressed={activePreset === p.id}
            onClick={() => update({ to: today, from: isoDay(Date.parse(today + 'T00:00:00Z') - (p.days - 1) * DAY) })}
          >
            {p.label}
          </Button>
        ))}
      </div>
      <label className="date-field">
        <span>From</span>
        <input type="date" className="sc-input" value={range.from} max={range.to} onChange={(e) => e.target.value && update({ from: e.target.value })} />
      </label>
      <label className="date-field">
        <span>To</span>
        <input type="date" className="sc-input" value={range.to} min={range.from} max={today} onChange={(e) => e.target.value && update({ to: e.target.value })} />
      </label>
      <label className="check-field">
        <input type="checkbox" checked={range.excludeTest} onChange={(e) => update({ excludeTest: e.target.checked })} />
        <span>Exclude test accounts (mock-user-*)</span>
      </label>
      {children}
    </div>
  );
}

// ── Data hook ───────────────────────────────────────────────────────────────
export function useAdminQuery<T>(path: string | null) {
  const { request } = useAdminAuth();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    const c = new AbortController();
    setLoading(true);
    setError(null);
    request<T>('GET', path, { signal: c.signal }).then(
      (d) => {
        if (!c.signal.aborted) {
          setData(d);
          setLoading(false);
        }
      },
      (err) => {
        if (c.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load data.');
        setLoading(false);
      }
    );
    return () => c.abort();
  }, [request, path, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, error, loading, retry };
}

export function QueryState({ error, loading, hasData, retry, children }: { error: string | null; loading: boolean; hasData: boolean; retry: () => void; children: ReactNode }) {
  if (error && !hasData)
    return (
      <Notice tone="error" title="Could not load analytics" action={<Button variant="secondary" size="sm" onClick={retry}>Try again</Button>}>
        {error}
      </Notice>
    );
  if (loading && !hasData) return <Spinner label="Loading analytics…" />;
  return <div aria-busy={loading}>{children}</div>;
}

// ── Charts ──────────────────────────────────────────────────────────────────
export interface SeriesSpec {
  label: string;
  values: number[];
}

function baseOptions(stacked: boolean, valueFormat: (n: number) => string, legend: boolean): ChartOptions<'line' | 'bar'> {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: legend, position: 'top', align: 'start', labels: { color: AXIS_TEXT, boxWidth: 12, boxHeight: 12, usePointStyle: true } },
      tooltip: {
        backgroundColor: '#0b1220',
        borderColor: '#3a4b66',
        borderWidth: 1,
        titleColor: '#f8fafc',
        bodyColor: '#cbd5e1',
        padding: 10,
        callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${valueFormat(Number(ctx.parsed.y))}` },
      },
    },
    scales: {
      x: { stacked, grid: { display: false }, ticks: { color: AXIS_TEXT, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 }, border: { color: GRID } },
      y: { stacked, beginAtZero: true, grid: { color: GRID }, border: { display: false }, ticks: { color: AXIS_TEXT, precision: 0, callback: (v) => valueFormat(Number(v)) } },
    },
  };
}

/**
 * One chart = one y-axis. Up to three series in fixed palette order, legend
 * when there are 2+, hover tooltips, and a data table for screen readers and
 * exact values.
 */
export function TimeChart({
  title,
  description,
  kind,
  labels,
  series,
  stacked = false,
  format = fmtInt,
}: {
  title: string;
  description: string;
  kind: 'line' | 'bar';
  labels: string[];
  series: SeriesSpec[];
  stacked?: boolean;
  format?: (n: number) => string;
}) {
  if (series.length > SERIES.length) throw new Error('TimeChart supports at most 3 series');
  const legend = series.length > 1;
  const datasets = series.map((s, i) =>
    kind === 'line'
      ? { label: s.label, data: s.values, borderColor: SERIES[i], backgroundColor: SERIES[i], borderWidth: 2, pointRadius: labels.length > 40 ? 0 : 2, pointHoverRadius: 4, tension: 0 }
      : { label: s.label, data: s.values, backgroundColor: SERIES[i], borderRadius: 4, borderSkipped: 'start' as const, borderWidth: { top: 2 }, borderColor: '#162238', maxBarThickness: 28 }
  );
  const options = baseOptions(stacked, format, legend);
  const total = series.map((s) => s.values.reduce((a, b) => a + b, 0));
  return (
    <figure className="chart-card">
      <figcaption>
        <h3 className="chart-title">{title}</h3>
        <p className="muted small">{description}</p>
      </figcaption>
      <div className="chart-box" role="img" aria-label={`${title}. ${series.map((s, i) => `${s.label}: ${format(total[i])} in total`).join('; ')}.`}>
        {kind === 'line' ? (
          <Line data={{ labels, datasets } as ChartData<'line'>} options={options as ChartOptions<'line'>} />
        ) : (
          <Bar data={{ labels, datasets } as ChartData<'bar'>} options={options as ChartOptions<'bar'>} />
        )}
      </div>
      <details className="chart-table">
        <summary>Show data table</summary>
        <div className="sc-table-wrap">
          <table className="sc-table">
            <caption className="sc-visually-hidden">{title}</caption>
            <thead>
              <tr>
                <th scope="col">Period</th>
                {series.map((s) => (
                  <th key={s.label} scope="col" className="sc-num">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((l, row) => (
                <tr key={l}>
                  <th scope="row">{l}</th>
                  {series.map((s) => (
                    <td key={s.label} className="sc-num">{format(s.values[row])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** Headline number with an optional change versus the previous period (text + arrow, never colour alone). */
export function Kpi({ label, value, current, previous, hint }: { label: string; value: string; current?: number; previous?: number; hint?: string }) {
  const delta = current !== undefined && previous !== undefined ? fmtDelta(current, previous) : null;
  return (
    <div className="sc-stat kpi" data-kpi={label}>
      <div className="sc-stat__value">{value}</div>
      <div className="sc-stat__label">{label}</div>
      {delta && (
        <div className={`kpi__delta kpi__delta--${delta.dir}`}>
          <span aria-hidden="true">{delta.dir === 'up' ? '▲' : delta.dir === 'down' ? '▼' : '•'}</span> {delta.text}
          <span className="muted"> vs previous period</span>
        </div>
      )}
      {hint && <div className="muted small">{hint}</div>}
    </div>
  );
}
