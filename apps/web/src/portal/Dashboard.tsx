import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, Grid, StatTile, colors } from '@strideclash/ui';
import { api } from '../api';
import { useApi } from '../useApi';
import { usePageTitle } from '../components/Layout';
import { LoadState } from '../components/shared';
import { formatArea, formatCount, formatDate, formatKm } from '../format';

const progressFmt = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
import { usePortal } from './auth';

const RANK_METRICS = [
  { value: 'territory', label: 'Area' },
  { value: 'zones', label: 'Zones' },
  { value: 'distance', label: 'Distance' },
];

export default function Dashboard() {
  usePageTitle('Dashboard');
  const { api: me, user } = usePortal();
  const [metric, setMetric] = useState('territory');
  const profile = useApi((s) => api.profile(user.id, s), [user.id]);
  const rank = useApi((s) => me.rank(metric, s), [me, metric]);
  const achievements = useApi((s) => me.achievementCatalogue(user.id, s), [me, user.id]);
  const progress = useApi((s) => me.progress(s), [me]);

  const stats = profile.data?.stats;
  const earned = achievements.data?.filter((a) => a.earned).length ?? 0;

  return (
    <>
      <h1 className="portal__title">Welcome back, {user.display_name}</h1>

      {progress.data?.available && progress.data.level !== undefined && (
        <section aria-labelledby="level-heading" className="portal__section" data-section="progress">
          <h2 id="level-heading" className="portal__h2">Level {progress.data.level}</h2>
          <Card className="rank-card">
            <div className="muted small">{formatCount(progress.data.xp)} XP · next level at {formatCount(progress.data.nextLevelAt)} XP</div>
            <div className="progress" role="progressbar" aria-label="Progress to the next level" aria-valuemin={progress.data.levelFloor} aria-valuemax={progress.data.nextLevelAt} aria-valuenow={progress.data.xp}>
              <div className="progress__bar" style={{ width: `${Math.min(100, Math.max(0, ((progress.data.xp! - progress.data.levelFloor!) / Math.max(1, progress.data.nextLevelAt! - progress.data.levelFloor!)) * 100))}%` }} />
            </div>
            <div className="small">
              Streak: {progress.data.streak?.current ?? 0} day(s) (best {progress.data.streak?.longest ?? 0}) · This week: {progress.data.week?.rank ? `#${progress.data.week.rank} of ${progress.data.week.rankedPlayers}` : 'not ranked yet'}
              {progress.data.season ? ` · ${progress.data.season.name}: ${progress.data.season.rank ? `#${progress.data.season.rank}` : 'not ranked yet'}` : ''}
            </div>
            <p className="muted small" style={{ marginTop: 6 }}>{progress.data.policy}</p>
          </Card>
        </section>
      )}

      <section aria-labelledby="totals-heading" className="portal__section">
        <h2 id="totals-heading" className="portal__h2">
          Your totals
        </h2>
        <LoadState status={profile.status} error={profile.error} retry={profile.retry} hasData={!!stats}>
          {stats && (
            <Grid min={160}>
              <StatTile label="Distance" value={formatKm(stats.total_distance)} color={colors.secondary} />
              <StatTile label="Activities" value={formatCount(stats.total_runs)} />
              <StatTile label="Zones held" value={formatCount(stats.total_zones)} color={colors.primary} />
              <StatTile label="Area held" value={formatArea(stats.total_territory)} color={colors.gold} />
            </Grid>
          )}
        </LoadState>
      </section>

      <section aria-labelledby="rank-heading" className="portal__section">
        <h2 id="rank-heading" className="portal__h2">
          Your global rank
        </h2>
        <div className="filter-group" role="group" aria-label="Rank by" style={{ marginBottom: 16 }}>
          {RANK_METRICS.map((m) => (
            <Button
              key={m.value}
              variant="secondary"
              size="sm"
              aria-pressed={metric === m.value}
              onClick={() => setMetric(m.value)}
            >
              {m.label}
            </Button>
          ))}
        </div>
        <LoadState status={rank.status} error={rank.error} retry={rank.retry} hasData={!!rank.data}>
          {rank.data && (
            <Card className="rank-card">
              {rank.data.position ? (
                <>
                  <div className="rank-card__position">#{formatCount(rank.data.position)}</div>
                  <div className="muted">
                    of {formatCount(rank.data.rankedPlayers)} ranked players by{' '}
                    {RANK_METRICS.find((m) => m.value === rank.data!.metric)?.label.toLowerCase()}
                  </div>
                </>
              ) : (
                <div className="muted">
                  Not ranked yet — record an activity in the app to join the leaderboard.
                </div>
              )}
            </Card>
          )}
        </LoadState>
        <p style={{ marginTop: 12 }}>
          <Link to="/leaderboard">Open the full leaderboard →</Link>
        </p>
      </section>

      <section aria-labelledby="ach-heading" className="portal__section">
        <h2 id="ach-heading" className="portal__h2">
          Achievements{' '}
          {achievements.data && (
            <span className="muted small">
              {earned} of {achievements.data.length} earned
            </span>
          )}
        </h2>
        <LoadState
          status={achievements.status}
          error={achievements.error}
          retry={achievements.retry}
          hasData={!!achievements.data}
        >
          <Grid min={220}>
            {achievements.data?.map((a) => {
              const pct = Math.max(0, Math.min(100, (a.progress / a.target) * 100));
              return (
                <Card key={a.id} className={a.earned ? 'achievement achievement--earned' : 'achievement'}>
                  <div className="achievement__head">
                    <span className="achievement__icon" aria-hidden="true">
                      {a.icon}
                    </span>
                    <strong>{a.title}</strong>
                    {a.earned && <Badge tone="success">Earned</Badge>}
                  </div>
                  <p className="muted small">{a.description}</p>
                  <div
                    className="progress"
                    role="progressbar"
                    aria-label={`${a.title} progress`}
                    aria-valuemin={0}
                    aria-valuemax={a.target}
                    aria-valuenow={Math.min(a.progress, a.target)}
                  >
                    <div className="progress__bar" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="muted small">
                    {progressFmt.format(Math.min(a.progress, a.target))} / {progressFmt.format(a.target)}
                  </div>
                  {(a.unlocked_at || a.xp_reward) ? (
                    <div className="muted small">
                      {a.unlocked_at ? `Unlocked ${formatDate(a.unlocked_at)}` : ''}
                      {a.unlocked_at && a.xp_reward ? ' · ' : ''}
                      {a.xp_reward ? `${a.xp_reward} XP` : ''}
                    </div>
                  ) : null}
                </Card>
              );
            })}
          </Grid>
        </LoadState>
      </section>
    </>
  );
}
