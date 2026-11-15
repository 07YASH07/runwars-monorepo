import { useState } from 'react';
import { Badge, Button, Grid } from '@strideclash/ui';
import { Kpi, QueryState, RangeControls, TimeChart, fmtArea, fmtInt, fmtKm, useAdminQuery, useRange } from '../analytics/shared';

interface Point {
  bucket: string;
  new_players: number;
  total_players: number;
  active_players: number;
  activities: number;
  runs: number;
  walks: number;
  rides: number;
  distance_meters: number;
  zones_claimed: number;
  area_claimed_sqm: number;
  posts: number;
  comments: number;
  likes: number;
}

type Interval = 'day' | 'week' | 'month';

function bucketLabel(bucket: string, interval: Interval) {
  const d = new Date(bucket + 'T00:00:00Z');
  if (interval === 'month') return d.toLocaleDateString('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const s = d.toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return interval === 'week' ? `Wk ${s}` : s;
}

export default function Analytics() {
  const { range } = useRange();
  const [interval, setGroupBy] = useState<Interval>('day');
  const ts = useAdminQuery<{ interval: Interval; points: Point[] }>(`/api/admin/analytics/timeseries?${range.query}&interval=${interval}`);
  const pts = ts.data?.points ?? [];
  const labels = pts.map((p) => bucketLabel(p.bucket, ts.data!.interval));
  const col = (k: keyof Point) => pts.map((p) => Number(p[k]) || 0);

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Analytics</h1>
          <p className="muted">Trends, rankings and engagement for the selected period (UTC). Aggregates only — no locations.</p>
        </div>
      </div>
      <RangeControls>
        <label className="date-field">
          <span>Group by</span>
          <select className="sc-select" value={interval} onChange={(e) => setGroupBy(e.target.value as Interval)} aria-label="Group by">
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
          </select>
        </label>
      </RangeControls>

      <QueryState error={ts.error} loading={ts.loading} hasData={!!ts.data} retry={ts.retry}>
        {ts.data && (
          <div className="chart-grid">
            <TimeChart title="New players" description="Accounts created in each period." kind="bar" labels={labels} series={[{ label: 'New players', values: col('new_players') }]} />
            <TimeChart title="Total players" description="Cumulative registered accounts at the end of each period." kind="line" labels={labels} series={[{ label: 'Total players', values: col('total_players') }]} />
            <TimeChart title="Active players" description="Distinct players who recorded, posted, commented or liked." kind="line" labels={labels} series={[{ label: 'Active players', values: col('active_players') }]} />
            <TimeChart
              title="Activities by type"
              description="Runs, walks and rides recorded."
              kind="bar"
              stacked
              labels={labels}
              series={[
                { label: 'Runs', values: col('runs') },
                { label: 'Walks', values: col('walks') },
                { label: 'Rides', values: col('rides') },
              ]}
            />
            <TimeChart title="Distance covered" description="Server-verified distance of all activities." kind="line" labels={labels} series={[{ label: 'Distance', values: col('distance_meters') }]} format={fmtKm} />
            <TimeChart title="Zones claimed" description="Zones claimed in each period that are still held." kind="bar" labels={labels} series={[{ label: 'Zones', values: col('zones_claimed') }]} />
            <TimeChart
              title="Community engagement"
              description="Posts, comments and likes."
              kind="line"
              labels={labels}
              series={[
                { label: 'Posts', values: col('posts') },
                { label: 'Comments', values: col('comments') },
                { label: 'Likes', values: col('likes') },
              ]}
            />
          </div>
        )}
      </QueryState>

      <Leaderboard key={'lb-' + range.query} query={range.query} />
      <Engagement key={'en-' + range.query} query={range.query} />
    </div>
  );
}

const METRICS = [
  { value: 'distance', label: 'Distance', format: fmtKm },
  { value: 'activities', label: 'Activities', format: fmtInt },
  { value: 'zones', label: 'Zones claimed', format: fmtInt },
  { value: 'area', label: 'Area claimed', format: fmtArea },
  { value: 'posts', label: 'Posts', format: fmtInt },
];
const PAGE = 10;

function Leaderboard({ query }: { query: string }) {
  const [metric, setMetric] = useState('distance');
  const [activity, setActivity] = useState('all');
  const [offset, setOffset] = useState(0);
  const lb = useAdminQuery<{ total: number; items: { rank: number; id: string; display_name: string | null; value: number }[] }>(
    `/api/admin/analytics/leaderboard?${query}&metric=${metric}&activity=${metric === 'posts' ? 'all' : activity}&limit=${PAGE}&offset=${offset}`
  );
  const m = METRICS.find((x) => x.value === metric)!;
  const total = lb.data?.total ?? 0;
  const reset = (fn: () => void) => {
    fn();
    setOffset(0);
  };
  return (
    <section className="dash-section" aria-labelledby="lb-h">
      <h2 id="lb-h" className="section-title">Top players</h2>
      <div className="analytics-filters">
        <label className="date-field">
          <span>Rank by</span>
          <select className="sc-select" value={metric} onChange={(e) => reset(() => setMetric(e.target.value))} aria-label="Rank by">
            {METRICS.map((x) => (
              <option key={x.value} value={x.value}>{x.label}</option>
            ))}
          </select>
        </label>
        {metric !== 'posts' && (
          <label className="date-field">
            <span>Activity</span>
            <select className="sc-select" value={activity} onChange={(e) => reset(() => setActivity(e.target.value))} aria-label="Activity type">
              <option value="all">All</option>
              <option value="run">Runs</option>
              <option value="walk">Walks</option>
              <option value="cycle">Rides</option>
            </select>
          </label>
        )}
      </div>
      <QueryState error={lb.error} loading={lb.loading} hasData={!!lb.data} retry={lb.retry}>
        {lb.data && lb.data.items.length === 0 ? (
          <p className="muted">No players recorded anything for this ranking in the selected period.</p>
        ) : (
          lb.data && (
            <>
              <div className="sc-table-wrap">
                <table className="sc-table" data-table="leaderboard">
                  <caption className="sc-visually-hidden">Top players by {m.label.toLowerCase()}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Rank</th>
                      <th scope="col">Player</th>
                      <th scope="col" className="sc-num">{m.label}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lb.data.items.map((r) => (
                      <tr key={r.id}>
                        <td>{r.rank}</td>
                        <td>{r.display_name || 'Runner'}</td>
                        <td className="sc-num">{m.format(r.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager offset={offset} total={total} onChange={setOffset} label="ranked players" />
            </>
          )
        )}
      </QueryState>
    </section>
  );
}

function Pager({ offset, total, onChange, label }: { offset: number; total: number; onChange: (o: number) => void; label: string }) {
  if (total <= PAGE) return <p className="muted small">{fmtInt(total)} {label}</p>;
  return (
    <nav className="pager" aria-label={`Pages of ${label}`}>
      <Button variant="secondary" size="sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - PAGE))}>Previous</Button>
      <span className="muted small">
        {fmtInt(offset + 1)}–{fmtInt(Math.min(offset + PAGE, total))} of {fmtInt(total)} {label}
      </span>
      <Button variant="secondary" size="sm" disabled={offset + PAGE >= total} onClick={() => onChange(offset + PAGE)}>Next</Button>
    </nav>
  );
}

interface EngagementData {
  totals: { posts: number; likes_on_posts: number; comments_on_posts: number; posting_players: number; posts_with_engagement: number; likes_per_post: number; comments_per_post: number; engagement_rate: number };
  byPostType: { post_type: string; posts: number }[];
  topPosts: { total: number; items: { id: number; post_type: string; excerpt: string; created_at: string; likes: number; comments: number; author_name: string | null }[] };
}

const POST_TYPE: Record<string, string> = { user: 'Written posts', run: 'Activity posts', territory: 'Zone captures', announcement: 'Announcements' };

function Engagement({ query }: { query: string }) {
  const [offset, setOffset] = useState(0);
  const e = useAdminQuery<EngagementData>(`/api/admin/analytics/engagement?${query}&limit=${PAGE}&offset=${offset}`);
  const d = e.data;
  return (
    <section className="dash-section" aria-labelledby="eng-h">
      <h2 id="eng-h" className="section-title">Community engagement</h2>
      <QueryState error={e.error} loading={e.loading} hasData={!!d} retry={e.retry}>
        {d && (
          <>
            <Grid min={170}>
              <Kpi label="Posts" value={fmtInt(d.totals.posts)} hint={`by ${fmtInt(d.totals.posting_players)} players`} />
              <Kpi label="Likes per post" value={d.totals.likes_per_post.toFixed(2)} />
              <Kpi label="Comments per post" value={d.totals.comments_per_post.toFixed(2)} />
              <Kpi label="Posts with any reaction" value={`${Math.round(d.totals.engagement_rate * 100)}%`} />
            </Grid>
            <p className="status-line">
              {d.byPostType.map((t) => (
                <Badge key={t.post_type}>
                  {POST_TYPE[t.post_type] || t.post_type}: {fmtInt(t.posts)}
                </Badge>
              ))}
            </p>
            <h3 className="chart-title" style={{ marginTop: 16 }}>Most engaging posts</h3>
            {d.topPosts.items.length === 0 ? (
              <p className="muted">No likes or comments in this period yet.</p>
            ) : (
              <>
                <div className="sc-table-wrap">
                  <table className="sc-table audit-table" data-table="top-posts">
                    <caption className="sc-visually-hidden">Posts with the most likes and comments</caption>
                    <thead>
                      <tr>
                        <th scope="col">Post</th>
                        <th scope="col">Author</th>
                        <th scope="col" className="sc-num">Likes</th>
                        <th scope="col" className="sc-num">Comments</th>
                        <th scope="col">Posted</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.topPosts.items.map((p) => (
                        <tr key={p.id}>
                          <td className="small">{p.excerpt || <span className="muted">(photo)</span>}</td>
                          <td>{p.author_name || 'Runner'}</td>
                          <td className="sc-num">{fmtInt(p.likes)}</td>
                          <td className="sc-num">{fmtInt(p.comments)}</td>
                          <td className="small">{new Date(p.created_at).toLocaleDateString('en')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager offset={offset} total={d.topPosts.total} onChange={setOffset} label="posts with reactions" />
              </>
            )}
          </>
        )}
      </QueryState>
    </section>
  );
}
