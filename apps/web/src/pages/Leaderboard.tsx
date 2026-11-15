import { useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Notice, Section } from '@strideclash/ui';
import { api } from '../api';
import type { Activity, Metric } from '../api';
import { useApi } from '../useApi';
import { usePageTitle } from '../components/Layout';
import { LeaderboardTable, LoadState, PlayerLink, metricValue } from '../components/shared';
import type { RankMetric, RankPeriod } from '../api';
import { formatCount, formatDate, formatKm, safeColor } from '../format';

const ACTIVITIES: { value: Activity; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'run', label: 'Runs' },
  { value: 'walk', label: 'Walks' },
  { value: 'cycle', label: 'Rides' },
];

const METRICS: { value: Metric; label: string }[] = [
  { value: 'territory', label: 'Area' },
  { value: 'zones', label: 'Zones' },
  { value: 'distance', label: 'Distance' },
];

function pick<T extends string>(value: string | null, allowed: { value: T }[], fallback: T): T {
  return allowed.some((a) => a.value === value) ? (value as T) : fallback;
}

function AllTimeBoard({ tabs }: { tabs: ReactNode }) {
  usePageTitle('Leaderboard');
  const [params, setParams] = useSearchParams();
  const activity = pick(params.get('activity'), ACTIVITIES, 'all');
  const metric = pick(params.get('metric'), METRICS, 'territory');
  const board = useApi((s) => api.leaderboard(activity, metric, s), [activity, metric]);

  const update = (key: 'activity' | 'metric', value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  // Players with nothing in the selected metric are not ranked.
  const rows = (board.data || []).filter((r) => metricValue(r, metric) > 0);
  const activityLabel = ACTIVITIES.find((a) => a.value === activity)!.label.toLowerCase();
  const metricLabel = METRICS.find((m) => m.value === metric)!.label.toLowerCase();

  return (
    <Section
      level={1}
      eyebrow="Leaderboard"
      title="Global rankings"
      lead="Live rankings of the top 20 players, straight from the game server."
    >
      {tabs}
      <div className="filters">
        <div className="filter-group" role="group" aria-label="Activity type">
          <span className="filter-group__label">Activity</span>
          {ACTIVITIES.map((a) => (
            <Button
              key={a.value}
              variant="secondary"
              size="sm"
              aria-pressed={activity === a.value}
              onClick={() => update('activity', a.value)}
            >
              {a.label}
            </Button>
          ))}
        </div>
        <div className="filter-group" role="group" aria-label="Rank by">
          <span className="filter-group__label">Rank by</span>
          {METRICS.map((m) => (
            <Button
              key={m.value}
              variant="secondary"
              size="sm"
              aria-pressed={metric === m.value}
              onClick={() => update('metric', m.value)}
            >
              {m.label}
            </Button>
          ))}
        </div>
      </div>

      <div aria-live="polite" aria-busy={board.status === 'loading'}>
        <LoadState status={board.status} error={board.error} retry={board.retry} hasData={!!board.data}>
          {rows.length > 0 ? (
            <LeaderboardTable
              rows={rows}
              metric={metric}
              caption={`Top players for ${activityLabel}, ranked by ${metricLabel}`}
            />
          ) : (
            <p className="muted">No players are ranked for this combination yet.</p>
          )}
        </LoadState>
      </div>
    </Section>
  );
}

const PERIODS: { value: 'all' | RankPeriod; label: string }[] = [
  { value: 'all', label: 'All time' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'season', label: 'Season' },
];

const RANK_METRICS: { value: RankMetric; label: string; format: (n: number) => string }[] = [
  { value: 'xp', label: 'XP', format: (n) => `${formatCount(n)} XP` },
  { value: 'distance', label: 'Distance', format: formatKm },
  { value: 'activities', label: 'Activities', format: formatCount },
  { value: 'zones', label: 'Zones', format: formatCount },
];

export default function Leaderboard() {
  const [params, setParams] = useSearchParams();
  const period = pick(params.get('period'), PERIODS, 'all');
  const setPeriod = (p: string) => {
    const next = new URLSearchParams();
    if (p !== 'all') next.set('period', p);
    setParams(next, { replace: true });
  };
  const tabs = (
    <div className="filter-group period-tabs" role="tablist" aria-label="Ranking period">
      {PERIODS.map((p) => (
        <Button key={p.value} variant="secondary" size="sm" role="tab" aria-selected={period === p.value} aria-pressed={period === p.value} onClick={() => setPeriod(p.value)}>
          {p.label}
        </Button>
      ))}
    </div>
  );
  return period === 'all' ? <AllTimeBoard tabs={tabs} /> : <PeriodBoard key={period} period={period} tabs={tabs} />;
}

function PeriodBoard({ period, tabs }: { period: RankPeriod; tabs: ReactNode }) {
  usePageTitle('Leaderboard');
  const [metric, setMetric] = useState<RankMetric>('xp');
  const [offset, setOffset] = useState(0);
  const board = useApi((s) => api.rankings(period, metric, offset, s), [period, metric, offset]);
  const m = RANK_METRICS.find((x) => x.value === metric)!;
  const d = board.data;
  const noSeason = board.status === 'error' && board.errorStatus === 404;
  const title = period === 'week' ? 'This week' : period === 'month' ? 'This month' : d?.season?.name || 'Season';

  return (
    <Section level={1} eyebrow="Leaderboard" title={title} lead="Rankings for the current period. Earn XP from verified activities, zones and battles.">
      {tabs}
      <div className="filters">
        <div className="filter-group" role="group" aria-label="Rank by">
          <span className="filter-group__label">Rank by</span>
          {RANK_METRICS.map((x) => (
            <Button key={x.value} variant="secondary" size="sm" aria-pressed={metric === x.value} onClick={() => { setMetric(x.value); setOffset(0); }}>
              {x.label}
            </Button>
          ))}
        </div>
      </div>
      {noSeason ? (
        <Notice title="No season is running right now">Check back soon — new seasons are announced in the news.</Notice>
      ) : d && !d.available ? (
        <Notice title="Weekly and seasonal rankings are coming soon">Until then, see the all-time leaderboard.</Notice>
      ) : (
        <div aria-live="polite" aria-busy={board.status === 'loading'}>
          <LoadState status={board.status} error={board.error} retry={board.retry} hasData={!!d}>
            {d && (
              <>
                {d.window && (
                  <p className="muted small" data-policy>
                    {formatDate(d.window.from)} – {formatDate(new Date(Date.parse(d.window.to) - 1).toISOString())} (UTC) · {d.policy}
                  </p>
                )}
                {d.items.length === 0 ? (
                  <p className="muted">Nobody is ranked yet for this period.</p>
                ) : (
                  <div className="sc-table-wrap">
                    <table className="sc-table" data-table="period-rankings">
                      <caption className="sc-visually-hidden">{title} ranked by {m.label}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Rank</th>
                          <th scope="col">Player</th>
                          <th scope="col" className="sc-num" aria-sort="descending">{m.label}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.items.map((r) => (
                          <tr key={r.id}>
                            <td><span className="rank">{r.rank}</span></td>
                            <td>
                              <span className="player-cell">
                                <span className="dot" style={{ background: safeColor(r.color) }} aria-hidden="true" />
                                <PlayerLink id={r.id} name={r.display_name} />
                              </span>
                            </td>
                            <td className="sc-num">{m.format(Number(r.value))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {(d.total ?? 0) > 20 && (
                  <nav className="cta-row" aria-label="Ranking pages">
                    <Button variant="secondary" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Previous</Button>
                    <span className="muted small">{offset + 1}–{Math.min(offset + 20, d.total!)} of {d.total}</span>
                    <Button variant="secondary" size="sm" disabled={offset + 20 >= (d.total ?? 0)} onClick={() => setOffset(offset + 20)}>Next</Button>
                  </nav>
                )}
              </>
            )}
          </LoadState>
        </div>
      )}
    </Section>
  );
}
