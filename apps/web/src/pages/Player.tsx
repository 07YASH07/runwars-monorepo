import { Link, useParams } from 'react-router-dom';
import { Avatar, Card, Container, Grid, Notice, Section, StatTile, colors } from '@strideclash/ui';
import { api, safeImageUrl } from '../api';
import type { PlayerProfile } from '../api';
import { useApi } from '../useApi';
import { usePageTitle } from '../components/Layout';
import { ClassBadge, LoadState } from '../components/shared';
import { formatArea, formatCount, formatKm, formatRelative, safeColor } from '../format';

export default function Player() {
  const { id = '' } = useParams();
  const profile = useApi((s) => api.profile(id, s), [id]);
  // While another player's profile is loading, never show the previous one.
  const data = profile.data && profile.data.user.id === id ? profile.data : null;
  usePageTitle(data?.user.display_name || 'Player');

  if (profile.status === 'error' && profile.errorStatus === 404) {
    return (
      <Section level={1} title="Player not found">
        <p className="muted">This player doesn’t exist or their account has been removed.</p>
        <Link to="/leaderboard">Back to the leaderboard</Link>
      </Section>
    );
  }

  if (!data) {
    return (
      <Section>
        <LoadState
          status={profile.status}
          error={profile.error}
          retry={profile.retry}
          hasData={false}
          loadingLabel="Loading player…"
        >
          {null}
        </LoadState>
      </Section>
    );
  }

  return <PlayerView data={data} />;
}

function PlayerView({ data }: { data: PlayerProfile }) {
  const { user, stats, posts } = data;
  const color = safeColor(user.color);
  const cover = safeImageUrl(user.cover_image_url);
  const avatar = safeImageUrl(user.avatar_url);
  const followers = data.followers?.length ?? 0;
  const following = data.following?.length ?? 0;

  return (
    <div className="player">
      <div
        className="player__cover"
        style={
          cover
            ? { backgroundImage: `url("${cover.replace(/["\\\n\r]/g, (c) => encodeURIComponent(c))}")` }
            : { background: `linear-gradient(120deg, ${color}55, ${colors.bgSurface})` }
        }
        role="presentation"
      />
      <Container>
        <div className="player__head">
          <Avatar name={user.display_name} src={avatar} size={104} ringColor={color} />
          <div>
            <h1 className="player__name">{user.display_name}</h1>
            <div className="player__badges">
              <ClassBadge type={user.character_type} />
              <span className="muted small">
                {formatCount(followers)} followers · {formatCount(following)} following
              </span>
            </div>
          </div>
        </div>
        {user.bio && <p className="player__bio">{user.bio}</p>}

        <Grid min={150} className="player__stats">
          <StatTile label="Distance" value={formatKm(stats.total_distance)} color={colors.secondary} />
          <StatTile label="Activities" value={formatCount(stats.total_runs)} />
          <StatTile label="Zones held" value={formatCount(stats.total_zones)} color={colors.primary} />
          <StatTile label="Area held" value={formatArea(stats.total_territory)} color={colors.gold} />
        </Grid>

        <h2 className="player__section-title">Posts</h2>
        {posts.length === 0 ? (
          <p className="muted">No posts yet.</p>
        ) : (
          <div className="feed">
            {posts.slice(0, 20).map((p) => {
              const img = safeImageUrl(p.image_url);
              return (
                <Card key={p.id} className="post">
                  <span className="muted small">{formatRelative(p.created_at)}</span>
                  <p className="post__body">{p.content}</p>
                  {img && (
                    <img className="post__image" src={img} alt={`Photo shared by ${user.display_name}`} loading="lazy" />
                  )}
                  <div className="post__footer muted small">
                    <span>{formatCount(p.likes_count)} likes</span>
                    <span>{formatCount(p.comments_count)} comments</span>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
        <div className="player__cta">
          <Notice title="Follow this runner in the app">
            Following, liking and commenting are available in the StrideClash Android app.{' '}
            <Link to="/download">Get the app</Link>
          </Notice>
        </div>
      </Container>
    </div>
  );
}
