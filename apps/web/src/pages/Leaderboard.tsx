import { useSearchParams } from 'react-router-dom';
import { Button, Section } from '@strideclash/ui';
import { api } from '../api';
import type { Activity, Metric } from '../api';
import { useApi } from '../useApi';
import { usePageTitle } from '../components/Layout';
import { LeaderboardTable, LoadState, metricValue } from '../components/shared';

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

export default function Leaderboard() {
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
