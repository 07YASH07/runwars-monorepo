import { Link } from 'react-router-dom';
import { Card, Container, Grid, Section, buttonClass } from '@strideclash/ui';
import { api } from '../api';
import { useApi } from '../useApi';
import { usePageTitle } from '../components/Layout';
import { LeaderboardTable, LoadState, PostCard, StatsGrid } from '../components/shared';
import { formatRelative } from '../format';
import { STEPS } from './HowItWorks';

export default function Home() {
  usePageTitle('');
  const stats = useApi((s) => api.publicStats(s), []);
  const top = useApi((s) => api.leaderboard('all', 'territory', s), []);
  const feed = useApi((s) => api.feed(3, 0, s), []);

  return (
    <>
      <section className="hero">
        <Container className="hero__inner">
          <div className="hero__copy">
            <span className="hero__badge">Android beta</span>
            <h1>
              Claim your streets.
              <br />
              <span className="gradient-text">Run your city.</span>
            </h1>
            <p className="hero__lead">
              StrideClash turns your runs, walks and rides into a territory game. The loop you cover becomes your zone
              on the map — until a rival outruns you for it.
            </p>
            <div className="hero__actions">
              <Link to="/download" className={buttonClass('primary', 'lg')}>
                Get the Android app
              </Link>
              <Link to="/how-it-works" className={buttonClass('secondary', 'lg')}>
                How it works
              </Link>
            </div>
          </div>
          <div className="hero__art" aria-hidden="true">
            <img src="/logo.png" alt="" width={320} height={320} />
          </div>
        </Container>
      </section>

      <Section eyebrow="Live from the game" title="The battleground right now">
        <LoadState
          status={stats.status}
          error={stats.error}
          retry={stats.retry}
          hasData={!!stats.data}
          loadingLabel="Loading live statistics…"
        >
          {stats.data && (
            <>
              <StatsGrid stats={stats.data} />
              <p className="muted small" style={{ marginTop: 12 }}>
                Updated {formatRelative(stats.data.generatedAt)} from the live game database.
              </p>
            </>
          )}
        </LoadState>
      </Section>

      <Section eyebrow="Three steps" title="From first run to district leader">
        <Grid min={220}>
          {STEPS.slice(0, 3).map((step, i) => (
            <Card key={step.title}>
              <div className="step-number">{i + 1}</div>
              <h3>{step.title}</h3>
              <p className="muted">{step.short}</p>
            </Card>
          ))}
        </Grid>
        <p style={{ marginTop: 20 }}>
          <Link to="/how-it-works">Read the full rules →</Link>
        </p>
      </Section>

      <Section eyebrow="Leaderboard" title="Top runners by area claimed">
        <LoadState status={top.status} error={top.error} retry={top.retry} hasData={!!top.data}>
          {top.data && top.data.length > 0 ? (
            <LeaderboardTable rows={top.data.slice(0, 5)} metric="territory" caption="Top five players by area" />
          ) : (
            <p className="muted">No rankings yet — be the first to claim a zone.</p>
          )}
        </LoadState>
        <p style={{ marginTop: 20 }}>
          <Link to="/leaderboard">See the full leaderboard →</Link>
        </p>
      </Section>

      <Section eyebrow="Community" title="Latest from runners">
        <LoadState status={feed.status} error={feed.error} retry={feed.retry} hasData={!!feed.data}>
          {feed.data && feed.data.length > 0 ? (
            <div className="feed">
              {feed.data.map((p) => (
                <PostCard key={p.id} post={p} />
              ))}
            </div>
          ) : (
            <p className="muted">No posts yet.</p>
          )}
        </LoadState>
        <p style={{ marginTop: 20 }}>
          <Link to="/community">Open the community feed →</Link>
        </p>
      </Section>
    </>
  );
}
