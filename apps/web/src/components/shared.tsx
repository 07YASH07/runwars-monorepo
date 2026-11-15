import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Avatar, Badge, Button, Card, Grid, Notice, Spinner, StatTile, colors, runnerClass } from '@strideclash/ui';
import type { FeedPost, LeaderboardRow, Metric, PublicStats } from '../api';
import { safeImageUrl } from '../api';
import { formatArea, formatCount, formatKm, formatRelative, safeColor } from '../format';

/** Spinner while loading, an error with a retry button, or the content. */
export function LoadState({
  status,
  error,
  retry,
  hasData,
  loadingLabel,
  children,
}: {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  retry: () => void;
  hasData: boolean;
  loadingLabel?: string;
  children: ReactNode;
}) {
  if (status === 'error' && !hasData) {
    return (
      <Notice
        tone="error"
        title="Could not load live data"
        action={
          <Button variant="secondary" size="sm" onClick={retry}>
            Try again
          </Button>
        }
      >
        {error}
      </Notice>
    );
  }
  if (status === 'loading' && !hasData) return <Spinner label={loadingLabel} />;
  return <>{children}</>;
}

export function StatsGrid({ stats }: { stats: PublicStats }) {
  return (
    <Grid min={160}>
      <StatTile label="Registered players" value={formatCount(stats.players)} color={colors.primary} />
      <StatTile label="Activities recorded" value={formatCount(stats.runs)} color={colors.secondary} />
      <StatTile label="Distance covered" value={formatKm(stats.distanceMeters)} color={colors.accent} />
      <StatTile label="Zones held" value={formatCount(stats.territories)} color={colors.gold} />
      <StatTile label="Area claimed" value={formatArea(stats.territoryAreaSqm)} />
      <StatTile label="Community posts" value={formatCount(stats.posts)} />
    </Grid>
  );
}

export function PlayerLink({ id, name, children }: { id: string; name?: string | null; children?: ReactNode }) {
  return (
    <Link to={`/players/${encodeURIComponent(id)}`} className="player-link">
      {children ?? (name || 'Runner')}
    </Link>
  );
}

export function ClassBadge({ type }: { type: string | null | undefined }) {
  const cls = runnerClass(type);
  if (!cls) return null;
  return (
    <Badge>
      <span aria-hidden="true">{cls.emoji}</span> {cls.name}
    </Badge>
  );
}

const MEDALS = [colors.gold, colors.silver, colors.bronze];

export function metricValue(row: LeaderboardRow, metric: Metric): number {
  if (metric === 'distance') return row.total_distance;
  if (metric === 'zones') return row.total_zones;
  return row.total_territory;
}

export function LeaderboardTable({ rows, metric, caption }: { rows: LeaderboardRow[]; metric: Metric; caption: string }) {
  return (
    <div className="sc-table-wrap">
      <table className="sc-table">
        <caption className="sc-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Player</th>
            <th scope="col" className="sc-num" aria-sort={metric === 'territory' ? 'descending' : undefined}>
              Area
            </th>
            <th scope="col" className="sc-num" aria-sort={metric === 'zones' ? 'descending' : undefined}>
              Zones
            </th>
            <th scope="col" className="sc-num" aria-sort={metric === 'distance' ? 'descending' : undefined}>
              Distance
            </th>
            <th scope="col" className="sc-num">
              Activities
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.id}>
              <td>
                <span className="rank" style={i < 3 ? { color: MEDALS[i] } : undefined}>
                  {i + 1}
                </span>
              </td>
              <td>
                <span className="player-cell">
                  <span className="dot" style={{ background: safeColor(row.color) }} aria-hidden="true" />
                  <PlayerLink id={row.id} name={row.display_name} />
                </span>
              </td>
              <td className="sc-num">{formatArea(row.total_territory)}</td>
              <td className="sc-num">{formatCount(row.total_zones)}</td>
              <td className="sc-num">{formatKm(row.total_distance)}</td>
              <td className="sc-num">{formatCount(row.total_runs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const POST_TYPE_LABEL: Record<string, string> = {
  territory: 'Zone captured',
  run: 'Activity',
  announcement: 'Announcement',
};

export function PostCard({ post }: { post: FeedPost }) {
  const isAnnouncement = post.post_type === 'announcement';
  const image = safeImageUrl(post.image_url);
  const name = post.display_name || 'Runner';
  return (
    <Card className="post">
      <div className="post__header">
        <Avatar name={name} size={40} ringColor={safeColor(post.color)} />
        <div className="post__meta">
          {isAnnouncement ? <strong>StrideClash team</strong> : <PlayerLink id={post.user_id} name={name} />}
          <span className="muted small">{formatRelative(post.created_at)}</span>
        </div>
        {POST_TYPE_LABEL[post.post_type] && (
          <Badge tone={isAnnouncement ? 'warning' : post.post_type === 'territory' ? 'success' : 'info'}>
            {POST_TYPE_LABEL[post.post_type]}
          </Badge>
        )}
      </div>
      {post.title && <h3 className="post__title">{post.title}</h3>}
      <p className="post__body">{post.content}</p>
      {post.territory_area ? <p className="muted small">Zone area: {formatArea(post.territory_area)}</p> : null}
      {image && <img className="post__image" src={image} alt={`Photo shared by ${name}`} loading="lazy" />}
      {!isAnnouncement && (
        <div className="post__footer muted small">
          <span>
            {formatCount(post.likes_count)} {post.likes_count === 1 ? 'like' : 'likes'}
          </span>
          <span>
            {formatCount(post.comments_count)} {post.comments_count === 1 ? 'comment' : 'comments'}
          </span>
        </div>
      )}
    </Card>
  );
}
