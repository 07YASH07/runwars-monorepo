import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, Notice, Spinner } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';
import { Outline } from '../components/Outline';
import { fmtArea, fmtKm } from '../analytics/shared';

interface BattleRow {
  id: number;
  attacker_id: string;
  attacker_name: string | null;
  defender_id: string;
  defender_name: string | null;
  winner_id: string;
  outcome: 'attacker_won' | 'defender_held';
  rule: string;
  attacker_value: number;
  defender_value: number;
  attacker_area: number | null;
  defender_area: number | null;
  dispute_status: string;
  disputed_at: string | null;
  created_at: string;
}

const TABS = [
  { id: 'open', label: 'Open disputes' },
  { id: 'any', label: 'All battles' },
  { id: 'upheld', label: 'Upheld' },
  { id: 'overturned', label: 'Overturned' },
];

export const RULE_TEXT: Record<string, string> = {
  lifetime_distance_v1: 'The player with more lifetime distance wins (attacker wins ties).',
};

function DisputeBadge({ status }: { status: string }) {
  if (status === 'none') return <span className="muted small">—</span>;
  const tone = status === 'open' ? 'warning' : status === 'overturned' ? 'info' : 'neutral';
  return <Badge tone={tone}>{status}</Badge>;
}

export default function Battles() {
  const { request } = useAdminAuth();
  const [params, setParams] = useSearchParams();
  const dispute = TABS.some((t) => t.id === params.get('dispute')) ? params.get('dispute')! : 'open';
  const player = params.get('player') || '';
  const [rows, setRows] = useState<BattleRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const load = useCallback(
    async (from: string | null) => {
      setLoading(true);
      setError(null);
      const q = new URLSearchParams({ dispute, limit: '25' });
      if (player) q.set('player', player);
      if (from) q.set('before', from);
      try {
        const r = await request<{ items: BattleRow[]; nextCursor: string | null; counts: Record<string, number> }>('GET', `/api/admin/battles?${q}`);
        setRows((prev) => (from ? [...prev, ...r.items] : r.items));
        setCursor(r.nextCursor);
        setCounts(r.counts);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load battles.');
      } finally {
        setLoading(false);
      }
    },
    [request, dispute, player]
  );
  useEffect(() => {
    setSelected(null);
    load(null);
  }, [load]);

  const tab = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('dispute', id);
    setParams(next, { replace: true });
  };

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Battles</h1>
          <p className="muted">Every zone battle with the inputs that decided it. Players can dispute a loss within 7 days.</p>
        </div>
      </div>
      <div className="filter-presets" role="tablist" aria-label="Disputes" style={{ marginBottom: 16 }}>
        {TABS.map((t) => (
          <Button key={t.id} variant="secondary" size="sm" role="tab" aria-selected={dispute === t.id} aria-pressed={dispute === t.id} onClick={() => tab(t.id)}>
            {t.label}
            {t.id !== 'any' && counts[t.id] !== undefined ? ` (${counts[t.id]})` : ''}
          </Button>
        ))}
      </div>
      <div className="admin-split">
        <div className="admin-split__list">
          {error && rows.length === 0 ? (
            <Notice tone="error" title="Could not load battles">{error}</Notice>
          ) : loading && rows.length === 0 ? (
            <Spinner label="Loading battles…" />
          ) : rows.length === 0 ? (
            <p className="muted">{dispute === 'open' ? 'No open disputes.' : 'No battles yet.'}</p>
          ) : (
            <div className="sc-table-wrap">
              <table className="sc-table admin-users-table" data-table="battles">
                <caption className="sc-visually-hidden">Battles</caption>
                <thead>
                  <tr>
                    <th scope="col">Attacker</th>
                    <th scope="col">Defender</th>
                    <th scope="col">Result</th>
                    <th scope="col">Dispute</th>
                    <th scope="col">When</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.id} className={selected === b.id ? 'is-selected' : undefined} data-battle-id={b.id}>
                      <td>
                        <button type="button" className="link-button" onClick={() => setSelected(b.id)}>{b.attacker_name || 'Runner'}</button>
                      </td>
                      <td>{b.defender_name || 'Runner'}</td>
                      <td className="small">{b.outcome === 'attacker_won' ? 'Attacker won' : 'Defender held'}</td>
                      <td><DisputeBadge status={b.dispute_status} /></td>
                      <td className="small">{new Date(b.created_at).toLocaleString('en')}</td>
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
          <BattlePanel key={selected} id={selected} onClose={() => setSelected(null)} onResolved={(st) => setRows((prev) => prev.map((r) => (r.id === selected ? { ...r, dispute_status: st } : r)))} />
        )}
      </div>
    </div>
  );
}

interface ZoneView {
  id: string;
  areaSquareMeters: number;
  color: string;
  activityType: string;
  outline?: { latitude: number; longitude: number }[];
}

interface BattleDetail {
  battle: BattleRow & {
    attacker_zone: ZoneView;
    defender_zone: ZoneView;
    dispute_reason: string | null;
    resolution_note: string | null;
    resolved_at: string | null;
    resolved_by_name: string | null;
    attacker_zone_exists: boolean;
    defender_zone_exists: boolean;
    loser_id: string;
  };
  canResolve: boolean;
}

function BattlePanel({ id, onClose, onResolved }: { id: number; onClose: () => void; onResolved: (status: string) => void }) {
  const { request } = useAdminAuth();
  const [d, setD] = useState<BattleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const reload = useCallback(() => {
    request<BattleDetail>('GET', `/api/admin/battles/${id}`).then(setD, (err) => setError(err instanceof Error ? err.message : 'Could not load the battle.'));
  }, [request, id]);
  useEffect(reload, [reload]);

  if (error) return <aside className="admin-split__panel"><Notice tone="error">{error}</Notice></aside>;
  if (!d) return <aside className="admin-split__panel"><Spinner label="Loading battle…" /></aside>;
  const b = d.battle;
  const attackerWon = b.outcome === 'attacker_won';
  const winnerName = attackerWon ? b.attacker_name : b.defender_name;
  const loserName = attackerWon ? b.defender_name : b.attacker_name;

  const resolve = async (decision: 'uphold' | 'overturn') => {
    if (reason.trim().length < 3) return setMsg('Give a reason of at least 3 characters.');
    if (decision === 'overturn' && !window.confirm(`Overturn: remove ${winnerName || 'the winner'}’s zone and restore ${loserName || 'the loser'}’s zone?`)) return;
    setBusy(true);
    try {
      const r = await request<{ dispute_status: string; zonesRemoved: string[]; zonesRestored: string[] }>('POST', `/api/admin/battles/${id}/resolve`, { body: { decision, reason: reason.trim() } });
      setMsg(decision === 'overturn' ? `Overturned: ${r.zonesRemoved.length} zone removed, ${r.zonesRestored.length} restored.` : 'Result upheld.');
      setReason('');
      onResolved(r.dispute_status);
      reload();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not resolve the dispute.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="admin-split__panel" aria-label={`Battle ${b.id}`}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{b.attacker_name || 'Runner'} vs {b.defender_name || 'Runner'}</h2>
          <div className="panel-badges">
            <Badge tone="info">{attackerWon ? 'Attacker won' : 'Defender held'}</Badge>
            <DisputeBadge status={b.dispute_status} />
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close battle">✕</Button>
      </div>
      <section className="panel-section">
        <h3>How it was decided</h3>
        <p className="small">{RULE_TEXT[b.rule] || b.rule}</p>
        <dl className="panel-dl">
          <dt>Attacker</dt>
          <dd>{b.attacker_name || 'Runner'} — {fmtKm(b.attacker_value)} lifetime</dd>
          <dt>Defender</dt>
          <dd>{b.defender_name || 'Runner'} — {fmtKm(b.defender_value)} lifetime</dd>
          <dt>When</dt>
          <dd>{new Date(b.created_at).toLocaleString('en')}</dd>
        </dl>
      </section>
      <section className="panel-section">
        <h3>Zones</h3>
        <div className="zone-pair">
          {(['attacker', 'defender'] as const).map((side) => {
            const z = side === 'attacker' ? b.attacker_zone : b.defender_zone;
            const exists = side === 'attacker' ? b.attacker_zone_exists : b.defender_zone_exists;
            return (
              <figure key={side} className="zone-fig">
                {z.outline ? <Outline points={z.outline} color={z.color} closed size={140} label={`${side} zone outline`} /> : null}
                <figcaption className="small">
                  {side === 'attacker' ? 'Attacker' : 'Defender'} · {fmtArea(z.areaSquareMeters)}
                  <div className="muted">{exists ? 'On the map now' : 'Not on the map'}</div>
                </figcaption>
              </figure>
            );
          })}
        </div>
        {!b.attacker_zone.outline && <p className="muted small">Zone outlines are shown to roles that manage zones.</p>}
      </section>
      {b.dispute_reason && (
        <section className="panel-section">
          <h3>Dispute from {loserName || 'the loser'}</h3>
          <p className="small">“{b.dispute_reason}”</p>
          {b.disputed_at && <p className="muted small">{new Date(b.disputed_at).toLocaleString('en')}</p>}
        </section>
      )}
      {b.resolved_at && (
        <p className="small">
          {b.dispute_status === 'overturned' ? 'Overturned' : 'Upheld'} by {b.resolved_by_name || 'an admin'}: “{b.resolution_note}”
        </p>
      )}
      {d.canResolve && (
        <section className="panel-section" aria-labelledby="resolve-h">
          <h3 id="resolve-h">Resolve dispute</h3>
          <div className="sc-field">
            <label className="sc-label" htmlFor="resolve-reason">Reason <span className="muted small">(required, saved in the audit log)</span></label>
            <textarea id="resolve-reason" className="sc-textarea" style={{ minHeight: 64 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {msg && <p className="small" role="status">{msg}</p>}
          <div className="cta-row" style={{ marginTop: 8 }}>
            <Button size="sm" disabled={busy} onClick={() => resolve('uphold')}>Uphold result</Button>
            <Button size="sm" variant="secondary" className="btn-danger-outline" disabled={busy} onClick={() => resolve('overturn')}>Overturn</Button>
          </div>
          <p className="muted small">Overturning removes the winner’s zone from this battle and restores the loser’s zone.</p>
        </section>
      )}
      {!d.canResolve && msg && <p className="small" role="status">{msg}</p>}
    </aside>
  );
}
