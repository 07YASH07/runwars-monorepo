import { useEffect, useState } from 'react';
import { Badge, Grid } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';
import { API_URL } from '../adminApi';
import { Kpi, QueryState, RangeControls, TimeChart, fmtArea, fmtInt, fmtKm, useAdminQuery, useRange } from '../analytics/shared';

interface Overview {
  range: { from: string; to: string; days: number; excludeTest: boolean };
  activePlayers: { dau: number; wau: number; mau: number; inRange: number; previousRange: number };
  totals: { players: number; activities: number; distance_meters: number; zones_held: number; area_held_sqm: number; zone_holders: number; posts: number; comments: number; likes: number; follows: number };
  inRange: Record<string, number>;
  previous: Record<string, number>;
  byActivityType: { activity_type: string; activities: number; distance_meters: number; players: number; zones_claimed: number; area_claimed_sqm: number }[];
  accountStatus: Record<string, number> | null;
  generatedAt: string;
}

interface Series {
  points: { bucket: string; activities: number; active_players: number; new_players: number }[];
}

const TYPE_LABEL: Record<string, string> = { run: 'Runs', walk: 'Walks', cycle: 'Rides' };

export function shortDay(iso: string) {
  return new Date(iso + 'T00:00:00Z').toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export default function Dashboard() {
  const { can } = useAdminAuth();
  const { range } = useRange();
  const ov = useAdminQuery<Overview>(`/api/admin/analytics/overview?${range.query}`);
  const ts = useAdminQuery<Series>(can('analytics.read') ? `/api/admin/analytics/timeseries?${range.query}&interval=${dayCount(range.from, range.to) > 120 ? 'week' : 'day'}` : null);
  const d = ov.data;

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Dashboard</h1>
          <p className="muted">Live numbers from the game database, for the selected period (UTC).</p>
        </div>
        <LivePlayers />
      </div>
      <RangeControls />

      <QueryState error={ov.error} loading={ov.loading} hasData={!!d} retry={ov.retry}>
        {d && (
          <>
            <section aria-labelledby="active-h" className="dash-section">
              <h2 id="active-h" className="section-title">Active players</h2>
              <p className="muted small">Players who recorded an activity, posted, commented or liked. Daily, weekly and monthly figures end on {d.range.to}.</p>
              <Grid min={180}>
                <Kpi label="Daily active (DAU)" value={fmtInt(d.activePlayers.dau)} />
                <Kpi label="Weekly active (WAU)" value={fmtInt(d.activePlayers.wau)} />
                <Kpi label="Monthly active (MAU)" value={fmtInt(d.activePlayers.mau)} />
                <Kpi label={`Active in period (${d.range.days} days)`} value={fmtInt(d.activePlayers.inRange)} current={d.activePlayers.inRange} previous={d.activePlayers.previousRange} />
              </Grid>
            </section>

            <section aria-labelledby="period-h" className="dash-section">
              <h2 id="period-h" className="section-title">This period</h2>
              <Grid min={180}>
                <Kpi label="New players" value={fmtInt(d.inRange.new_players)} current={d.inRange.new_players} previous={d.previous.new_players} />
                <Kpi label="Activities recorded" value={fmtInt(d.inRange.activities)} current={d.inRange.activities} previous={d.previous.activities} />
                <Kpi label="Distance covered" value={fmtKm(d.inRange.distance_meters)} current={d.inRange.distance_meters} previous={d.previous.distance_meters} />
                <Kpi label="Zones claimed (still held)" value={fmtInt(d.inRange.zones_claimed)} current={d.inRange.zones_claimed} previous={d.previous.zones_claimed} hint={fmtArea(d.inRange.area_claimed_sqm)} />
                <Kpi label="Posts" value={fmtInt(d.inRange.posts)} current={d.inRange.posts} previous={d.previous.posts} />
                <Kpi label="Comments and likes" value={fmtInt(d.inRange.comments + d.inRange.likes)} current={d.inRange.comments + d.inRange.likes} previous={d.previous.comments + d.previous.likes} />
              </Grid>
            </section>

            {ts.data && (
              <section className="dash-section">
                <TimeChart
                  title="Activities and active players"
                  description="Per day (per week for ranges over 120 days)."
                  kind="line"
                  labels={ts.data.points.map((p) => shortDay(p.bucket))}
                  series={[
                    { label: 'Activities', values: ts.data.points.map((p) => p.activities) },
                    { label: 'Active players', values: ts.data.points.map((p) => p.active_players) },
                  ]}
                />
              </section>
            )}

            <section aria-labelledby="types-h" className="dash-section">
              <h2 id="types-h" className="section-title">By activity type</h2>
              <div className="sc-table-wrap">
                <table className="sc-table" data-table="activity-types">
                  <caption className="sc-visually-hidden">Activities by type for the selected period</caption>
                  <thead>
                    <tr>
                      <th scope="col">Type</th>
                      <th scope="col" className="sc-num">Activities</th>
                      <th scope="col" className="sc-num">Distance</th>
                      <th scope="col" className="sc-num">Players</th>
                      <th scope="col" className="sc-num">Zones claimed</th>
                      <th scope="col" className="sc-num">Area claimed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.byActivityType.map((t) => (
                      <tr key={t.activity_type}>
                        <th scope="row">{TYPE_LABEL[t.activity_type] || t.activity_type}</th>
                        <td className="sc-num">{fmtInt(t.activities)}</td>
                        <td className="sc-num">{fmtKm(t.distance_meters)}</td>
                        <td className="sc-num">{fmtInt(t.players)}</td>
                        <td className="sc-num">{fmtInt(t.zones_claimed)}</td>
                        <td className="sc-num">{fmtArea(t.area_claimed_sqm)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section aria-labelledby="totals-h" className="dash-section">
              <h2 id="totals-h" className="section-title">All time</h2>
              <Grid min={160}>
                <Kpi label="Players" value={fmtInt(d.totals.players)} />
                <Kpi label="Activities" value={fmtInt(d.totals.activities)} />
                <Kpi label="Distance" value={fmtKm(d.totals.distance_meters)} />
                <Kpi label="Zones held" value={fmtInt(d.totals.zones_held)} hint={`${fmtArea(d.totals.area_held_sqm)} by ${fmtInt(d.totals.zone_holders)} players`} />
                <Kpi label="Posts" value={fmtInt(d.totals.posts)} hint={`${fmtInt(d.totals.comments)} comments · ${fmtInt(d.totals.likes)} likes`} />
                <Kpi label="Follows" value={fmtInt(d.totals.follows)} />
              </Grid>
              {d.accountStatus && (
                <p className="status-line">
                  Accounts: <Badge tone="success">{fmtInt(d.accountStatus.active)} active</Badge>{' '}
                  <Badge tone="warning">{fmtInt(d.accountStatus.suspended)} suspended</Badge>{' '}
                  <Badge>{fmtInt(d.accountStatus.banned)} banned</Badge>
                </p>
              )}
              <p className="muted small">Updated {new Date(d.generatedAt).toLocaleTimeString('en')} · figures are cached for up to a minute.</p>
            </section>
          </>
        )}
      </QueryState>
    </div>
  );
}

function dayCount(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

/** Players connected right now, from the public /health endpoint (a count only, no locations). */
function LivePlayers() {
  const q = useHealth();
  return (
    <div className="live-pill" aria-live="polite">
      <span className="live-dot" aria-hidden="true" /> {q === null ? 'Live: …' : `${fmtInt(q)} players online now`}
    </div>
  );
}

function useHealth() {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch(`${API_URL}/health`)
        .then((r) => r.json())
        .then((j) => !stop && setN(Number(j.playersCount) || 0))
        .catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  return n;
}
