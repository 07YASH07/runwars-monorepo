import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, Grid, Notice, Spinner, StatTile } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';
import { Outline } from '../components/Outline';
import { fmtArea, fmtKm } from '../analytics/shared';

interface Flag {
  code: string;
  severity: string;
  detail: string;
}

interface RunRow {
  id: number;
  user_id: string;
  display_name: string | null;
  activity_type: string;
  distance_meters: number;
  created_at: string;
  verification_status: string | null;
  flags: Flag[];
  duration_s: number | null;
  avg_speed_kmh: number | null;
  max_speed_kmh: number | null;
  zones: number;
  reviewed_at: string | null;
  review_note: string | null;
}

const STATUS_TABS = [
  { id: 'flagged', label: 'Flagged' },
  { id: 'unverified', label: 'Unverified' },
  { id: 'verified', label: 'Verified' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'unchecked', label: 'Not checked' },
  { id: 'all', label: 'All' },
];
const TYPE: Record<string, string> = { run: 'Run', walk: 'Walk', cycle: 'Ride' };

export function VerificationBadge({ status }: { status: string | null }) {
  if (!status) return <Badge>Not checked</Badge>;
  const tone = status === 'verified' ? 'success' : status === 'flagged' ? 'warning' : status === 'unverified' ? 'info' : 'neutral';
  return (
    <Badge tone={tone} className={status === 'rejected' ? 'badge-banned' : undefined}>
      {status}
    </Badge>
  );
}

const minutes = (s: number | null) => (s == null ? '—' : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.round(s / 60)} min`);
const kmh = (n: number | null) => (n == null ? '—' : `${n.toFixed(1)} km/h`);

export default function ActivityReview() {
  const { request } = useAdminAuth();
  const [params, setParams] = useSearchParams();
  const status = STATUS_TABS.some((t) => t.id === params.get('status')) ? params.get('status')! : 'flagged';
  const user = params.get('user') || '';
  const [rows, setRows] = useState<RunRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const load = useCallback(
    async (from: string | null) => {
      setLoading(true);
      setError(null);
      const q = new URLSearchParams({ status, limit: '25' });
      if (user) q.set('user', user);
      if (from) q.set('before', from);
      try {
        const r = await request<{ items: RunRow[]; nextCursor: string | null; counts: Record<string, number> }>('GET', `/api/admin/runs?${q}`);
        setRows((prev) => (from ? [...prev, ...r.items] : r.items));
        setCursor(r.nextCursor);
        setCounts(r.counts);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load activities.');
      } finally {
        setLoading(false);
      }
    },
    [request, status, user]
  );

  useEffect(() => {
    setSelected(null);
    load(null);
  }, [load]);

  const setStatus = (s: string) => {
    const next = new URLSearchParams(params);
    next.set('status', s);
    setParams(next, { replace: true });
  };

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Activity review</h1>
          <p className="muted">The server checks every new activity for impossible speeds, GPS jumps and gaps. Review what it flagged.</p>
        </div>
      </div>
      <div className="filter-presets" role="tablist" aria-label="Verification status" style={{ marginBottom: 16 }}>
        {STATUS_TABS.map((t) => (
          <Button key={t.id} variant="secondary" size="sm" role="tab" aria-selected={status === t.id} aria-pressed={status === t.id} onClick={() => setStatus(t.id)}>
            {t.label}
            {t.id !== 'all' && counts[t.id] !== undefined ? ` (${counts[t.id]})` : ''}
          </Button>
        ))}
      </div>
      {user && (
        <p className="small" style={{ marginBottom: 12 }}>
          Showing one player only.{' '}
          <button
            type="button"
            className="link-button small"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete('user');
              setParams(next, { replace: true });
            }}
          >
            Show everyone
          </button>
        </p>
      )}

      <div className="admin-split">
        <div className="admin-split__list">
          {error && rows.length === 0 ? (
            <Notice tone="error" title="Could not load activities">{error}</Notice>
          ) : loading && rows.length === 0 ? (
            <Spinner label="Loading activities…" />
          ) : rows.length === 0 ? (
            <p className="muted">Nothing here.</p>
          ) : (
            <div className="sc-table-wrap">
              <table className="sc-table admin-users-table" data-table="runs">
                <caption className="sc-visually-hidden">Activities</caption>
                <thead>
                  <tr>
                    <th scope="col">Player</th>
                    <th scope="col">Type</th>
                    <th scope="col" className="sc-num">Distance</th>
                    <th scope="col" className="sc-num">Avg speed</th>
                    <th scope="col">Status</th>
                    <th scope="col">When</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={selected === r.id ? 'is-selected' : undefined} data-run-id={r.id}>
                      <td>
                        <button type="button" className="link-button" onClick={() => setSelected(r.id)}>
                          {r.display_name || 'Runner'}
                        </button>
                        {r.flags?.length > 0 && <div className="muted small">{r.flags.map((f) => f.code.replace(/_/g, ' ')).join(', ')}</div>}
                      </td>
                      <td>{TYPE[r.activity_type] || r.activity_type}</td>
                      <td className="sc-num">{fmtKm(r.distance_meters)}</td>
                      <td className="sc-num">{kmh(r.avg_speed_kmh)}</td>
                      <td><VerificationBadge status={r.verification_status} /></td>
                      <td className="small">{new Date(r.created_at).toLocaleString('en')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > 0 && (
            <div className="cta-row">
              {loading ? <Spinner label="Loading…" /> : cursor ? <Button variant="secondary" onClick={() => load(cursor)}>Load more</Button> : <span className="muted small">End of list.</span>}
            </div>
          )}
        </div>
        {selected !== null && (
          <RunPanel
            key={selected}
            id={selected}
            onClose={() => setSelected(null)}
            onReviewed={(st) => setRows((prev) => prev.map((r) => (r.id === selected ? { ...r, verification_status: st } : r)))}
          />
        )}
      </div>
    </div>
  );
}

interface RunDetail {
  run: RunRow & { reviewed_by_name: string | null; point_count: number };
  route?: { latitude: number; longitude: number }[];
  routeHidden: boolean;
  zones: { id: string; area_square_meters: number }[];
  battles: { id: number; outcome: string }[];
  canReview: boolean;
}

function RunPanel({ id, onClose, onReviewed }: { id: number; onClose: () => void; onReviewed: (status: string) => void }) {
  const { request } = useAdminAuth();
  const [d, setD] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [removeZones, setRemoveZones] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(() => {
    request<RunDetail>('GET', `/api/admin/runs/${id}`).then(setD, (err) => setError(err instanceof Error ? err.message : 'Could not load the activity.'));
  }, [request, id]);
  useEffect(reload, [reload]);

  if (error) return <aside className="admin-split__panel"><Notice tone="error">{error}</Notice></aside>;
  if (!d) return <aside className="admin-split__panel"><Spinner label="Loading activity…" /></aside>;
  const r = d.run;

  const review = async (decision: 'verify' | 'reject') => {
    setError(null);
    if (reason.trim().length < 3) return setNotice('Give a reason of at least 3 characters.');
    if (decision === 'reject' && removeZones && !window.confirm(`Remove ${d.zones.length} zone(s) claimed by this activity?`)) return;
    setBusy(true);
    try {
      const res = await request<{ status: string; zonesRemoved: string[] }>('POST', `/api/admin/runs/${id}/review`, {
        body: { decision, reason: reason.trim(), removeZones: decision === 'reject' && removeZones },
      });
      setNotice(`Marked ${res.status}${res.zonesRemoved.length ? `; ${res.zonesRemoved.length} zone(s) removed` : ''}.`);
      setReason('');
      setRemoveZones(false);
      onReviewed(res.status);
      reload();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Review failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="admin-split__panel" aria-label={`Activity ${r.id}`}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{TYPE[r.activity_type] || r.activity_type} by {r.display_name || 'Runner'}</h2>
          <div className="panel-badges">
            <VerificationBadge status={r.verification_status} />
            <span className="muted small">{new Date(r.created_at).toLocaleString('en')}</span>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close activity">✕</Button>
      </div>
      <Grid min={110} className="panel-stats">
        <StatTile label="Distance" value={fmtKm(r.distance_meters)} />
        <StatTile label="Duration" value={minutes(r.duration_s)} />
        <StatTile label="Avg speed" value={kmh(r.avg_speed_kmh)} />
        <StatTile label="Max speed" value={kmh(r.max_speed_kmh)} />
      </Grid>
      {r.flags?.length > 0 ? (
        <section className="panel-section">
          <h3>Why it was {r.verification_status}</h3>
          <ul className="history">
            {r.flags.map((f) => (
              <li key={f.code}>
                <strong>{f.code.replace(/_/g, ' ')}</strong> <span className="muted small">({f.severity})</span>
                <div className="small">{f.detail}</div>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="muted small">{r.verification_status ? 'No problems found.' : 'Recorded before verification existed.'}</p>
      )}
      <section className="panel-section">
        <h3>Route</h3>
        {d.routeHidden ? (
          <p className="muted small">Raw GPS routes are private. Your role can review the numbers but not view the route.</p>
        ) : (
          <>
            <Outline points={d.route || []} label={`Route of activity ${r.id}`} size={220} />
            <p className="muted small">{r.point_count} GPS points. Viewing this route was recorded in the audit log.</p>
          </>
        )}
      </section>
      <section className="panel-section">
        <h3>Effects</h3>
        <p className="small">
          {d.zones.length ? `${d.zones.length} zone(s) still held from this activity (${d.zones.map((z) => fmtArea(z.area_square_meters)).join(', ')}).` : 'No zones held from this activity.'}{' '}
          {d.battles.length ? `${d.battles.length} battle(s) started by it.` : ''}
        </p>
      </section>
      {r.reviewed_at && (
        <p className="small">
          Reviewed by {r.reviewed_by_name || 'an admin'} on {new Date(r.reviewed_at).toLocaleString('en')}: “{r.review_note}”
        </p>
      )}
      {d.canReview ? (
        <section className="panel-section" aria-labelledby="review-h">
          <h3 id="review-h">Review</h3>
          <div className="sc-field">
            <label className="sc-label" htmlFor="review-reason">Reason <span className="muted small">(required, saved in the audit log)</span></label>
            <textarea id="review-reason" className="sc-textarea" style={{ minHeight: 64 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {d.zones.length > 0 && (
            <label className="check-field">
              <input type="checkbox" checked={removeZones} onChange={(e) => setRemoveZones(e.target.checked)} />
              <span>When rejecting, also remove the {d.zones.length} zone(s) this activity claimed</span>
            </label>
          )}
          {notice && <p className="small" role="status">{notice}</p>}
          <div className="cta-row" style={{ marginTop: 8 }}>
            <Button size="sm" disabled={busy} onClick={() => review('verify')}>Approve</Button>
            <Button size="sm" variant="secondary" className="btn-danger-outline" disabled={busy} onClick={() => review('reject')}>Reject</Button>
          </div>
          <p className="muted small">Rankings are not changed by reviews yet; that rule arrives with seasons (Phase 8).</p>
        </section>
      ) : (
        <p className="muted small">This activity belongs to an account with an equal or higher role than yours.</p>
      )}
    </aside>
  );
}
