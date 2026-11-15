import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Badge, Button, Notice, Spinner } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';
import { fmtInt, fmtKm } from '../analytics/shared';

interface Season {
  id: number;
  name: string;
  starts_at: string;
  ends_at: string;
  finalized_at: string | null;
  state: 'upcoming' | 'active' | 'ended' | 'finalized';
  standings: number;
}

interface Standing {
  rank: number;
  id: string;
  display_name: string | null;
  xp: number;
  distance: number;
  activities: number;
  zones: number;
}

const STATE_TONE: Record<Season['state'], 'info' | 'success' | 'warning' | 'neutral'> = {
  upcoming: 'info',
  active: 'success',
  ended: 'warning',
  finalized: 'neutral',
};
const when = (iso: string) => new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
/** <input type="datetime-local"> value in the admin's local time. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export default function Seasons() {
  const { request } = useAdminAuth();
  const [items, setItems] = useState<Season[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const load = useCallback(() => {
    request<{ items: Season[] }>('GET', '/api/admin/seasons').then(
      (r) => { setItems(r.items); setError(null); },
      (err) => setError(err instanceof Error ? err.message : 'Could not load seasons.')
    );
  }, [request]);
  useEffect(load, [load]);

  const current = items?.find((s) => s.id === selected) || null;

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Seasons</h1>
          <p className="muted">Seasons rank players by XP earned from verified activities between the start and end. Finalize a season after it ends to freeze its standings.</p>
        </div>
      </div>
      {error && !items ? (
        <Notice tone="error" title="Could not load seasons">{error}</Notice>
      ) : !items ? (
        <Spinner label="Loading seasons…" />
      ) : (
        <div className="admin-split">
          <div className="admin-split__list">
            <CreateSeason onCreated={(s) => { load(); setSelected(s.id); }} />
            {items.length === 0 ? (
              <p className="muted" style={{ marginTop: 16 }}>No seasons yet.</p>
            ) : (
              <div className="sc-table-wrap" style={{ marginTop: 16 }}>
                <table className="sc-table" data-table="seasons">
                  <caption className="sc-visually-hidden">Seasons</caption>
                  <thead>
                    <tr>
                      <th scope="col">Season</th>
                      <th scope="col">Status</th>
                      <th scope="col">Starts</th>
                      <th scope="col">Ends</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((s) => (
                      <tr key={s.id} className={selected === s.id ? 'is-selected' : undefined}>
                        <td><button type="button" className="link-button" onClick={() => setSelected(s.id)}>{s.name}</button></td>
                        <td><Badge tone={STATE_TONE[s.state]}>{s.state}</Badge></td>
                        <td className="small">{when(s.starts_at)}</td>
                        <td className="small">{when(s.ends_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {current && <SeasonPanel key={`${current.id}:${current.state}:${current.ends_at}`} season={current} onChanged={load} onClose={() => setSelected(null)} />}
        </div>
      )}
    </div>
  );
}

function CreateSeason({ onCreated }: { onCreated: (s: Season) => void }) {
  const { request } = useAdminAuth();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return <Button onClick={() => setOpen(true)}>New season</Button>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !startsAt || !endsAt) return setError('Fill in the name, start and end.');
    setBusy(true);
    try {
      const s = await request<Season>('POST', '/api/admin/seasons', {
        body: { name: name.trim(), startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() },
      });
      setOpen(false);
      setName('');
      setStartsAt('');
      setEndsAt('');
      onCreated(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the season.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sc-card season-form" onSubmit={submit} aria-label="New season">
      <h2 className="section-title">New season</h2>
      <div className="sc-field">
        <label className="sc-label" htmlFor="season-name">Name</label>
        <input id="season-name" className="sc-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Winter 2026" />
      </div>
      <div className="season-dates">
        <div className="sc-field">
          <label className="sc-label" htmlFor="season-start">Starts (your local time)</label>
          <input id="season-start" className="sc-input" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        </div>
        <div className="sc-field">
          <label className="sc-label" htmlFor="season-end">Ends</label>
          <input id="season-end" className="sc-input" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
        </div>
      </div>
      {error && <p className="sc-field-error" role="alert">{error}</p>}
      <div className="cta-row" style={{ marginTop: 4 }}>
        <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create season'}</Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <p className="muted small">Seasons can’t overlap and can last up to 366 days.</p>
    </form>
  );
}

function SeasonPanel({ season, onChanged, onClose }: { season: Season; onChanged: () => void; onClose: () => void }) {
  const { request } = useAdminAuth();
  const [name, setName] = useState(season.name);
  const [startsAt, setStartsAt] = useState(toLocalInput(season.starts_at));
  const [endsAt, setEndsAt] = useState(toLocalInput(season.ends_at));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [standings, setStandings] = useState<{ total: number; items: Standing[] } | null>(null);
  const editable = season.state === 'upcoming' || season.state === 'active';

  useEffect(() => {
    if (season.state === 'upcoming') return;
    request<{ total?: number; items: Standing[] }>('GET', `/api/rankings?period=season&season=${season.id}&metric=xp&limit=10`).then(
      (r) => setStandings({ total: r.total ?? 0, items: r.items }),
      () => setStandings({ total: 0, items: [] })
    );
  }, [request, season.id, season.state]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const body: Record<string, string> = { name: name.trim(), endsAt: new Date(endsAt).toISOString() };
      if (season.state === 'upcoming') body.startsAt = new Date(startsAt).toISOString();
      await request('PATCH', `/api/admin/seasons/${season.id}`, { body });
      setMsg('Saved.');
      onChanged();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const finalize = async () => {
    if (!window.confirm(`Finalize “${season.name}”? Its standings are frozen and every participant is told their final rank. This cannot be undone.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await request<{ participants: number }>('POST', `/api/admin/seasons/${season.id}/finalize`);
      setMsg(`Finalized: ${r.participants} participants ranked and notified.`);
      onChanged();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not finalize.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="admin-split__panel" aria-label={`Season ${season.name}`}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{season.name}</h2>
          <div className="panel-badges"><Badge tone={STATE_TONE[season.state]}>{season.state}</Badge></div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close season">✕</Button>
      </div>
      <dl className="panel-dl">
        <dt>Starts</dt><dd>{when(season.starts_at)}</dd>
        <dt>Ends</dt><dd>{when(season.ends_at)}</dd>
        {season.finalized_at && (<><dt>Finalized</dt><dd>{when(season.finalized_at)}</dd></>)}
      </dl>
      {msg && <p className="small" role="status">{msg}</p>}

      {editable && (
        <section className="panel-section">
          <h3>Edit</h3>
          <form onSubmit={save}>
            <div className="sc-field">
              <label className="sc-label" htmlFor="edit-season-name">Name</label>
              <input id="edit-season-name" className="sc-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            {season.state === 'upcoming' && (
              <div className="sc-field">
                <label className="sc-label" htmlFor="edit-season-start">Starts</label>
                <input id="edit-season-start" className="sc-input" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
              </div>
            )}
            <div className="sc-field">
              <label className="sc-label" htmlFor="edit-season-end">Ends</label>
              <input id="edit-season-end" className="sc-input" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
            </div>
            <Button type="submit" size="sm" disabled={busy}>Save changes</Button>
            {season.state === 'active' && <p className="muted small">The start of a running season can’t be moved.</p>}
          </form>
        </section>
      )}

      {season.state === 'ended' && (
        <section className="panel-section">
          <h3>Finalize</h3>
          <p className="small">The season is over. Finalizing freezes the standings below and notifies every participant.</p>
          <Button size="sm" disabled={busy} onClick={finalize}>Finalize season</Button>
        </section>
      )}

      {season.state !== 'upcoming' && (
        <section className="panel-section">
          <h3>{season.state === 'finalized' ? 'Final standings' : 'Current standings'} {standings ? <span className="muted small">({fmtInt(standings.total)} ranked)</span> : null}</h3>
          {!standings ? (
            <Spinner label="Loading standings…" />
          ) : standings.items.length === 0 ? (
            <p className="muted small">Nobody has earned XP in this season yet.</p>
          ) : (
            <table className="sc-table" data-table="standings">
              <caption className="sc-visually-hidden">Top 10</caption>
              <thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col" className="sc-num">XP</th><th scope="col" className="sc-num">Distance</th></tr></thead>
              <tbody>
                {standings.items.map((r) => (
                  <tr key={r.id}><td>{r.rank}</td><td>{r.display_name || 'Runner'}</td><td className="sc-num">{fmtInt(r.xp)}</td><td className="sc-num">{fmtKm(r.distance)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </aside>
  );
}
