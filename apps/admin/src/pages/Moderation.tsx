import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, Button, Notice, Spinner } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';
import { roleLabel } from '../adminApi';

type TargetType = 'post' | 'comment' | 'user';

interface QueueItem {
  target_type: TargetType;
  target_id: string;
  owner_id: string | null;
  owner_name: string | null;
  reports: number;
  reporters: number;
  reasons: string[];
  first_reported_at: string;
  last_reported_at: string;
  snapshot: Record<string, any>;
}

interface HistoryItem {
  id: number;
  action: string;
  target_type: TargetType;
  target_id: string;
  owner_name: string | null;
  actor_name: string | null;
  actor_role: string | null;
  reason: string;
  reports: number;
  restored: boolean;
  restores_action_id: number | null;
  excerpt: string;
  created_at: string;
}

const NOUN: Record<TargetType, string> = { post: 'Post', comment: 'Comment', user: 'Profile' };
const REASON: Record<string, string> = {
  spam: 'Spam', harassment: 'Harassment', hate: 'Hate speech', sexual: 'Sexual content', violence: 'Violence',
  cheating: 'Cheating', impersonation: 'Impersonation', privacy: 'Private information', other: 'Other',
};
const ACTION_LABEL: Record<string, string> = {
  remove: 'Remove', dismiss: 'Dismiss reports', clear_bio: 'Clear bio', clear_avatar: 'Remove profile picture',
  clear_cover: 'Remove cover photo', reset_name: 'Reset display name',
  remove_post: 'Post removed', remove_comment: 'Comment removed', restore: 'Restored',
};
const excerptOf = (s: Record<string, any> | null | undefined) => (s ? String(s.content ?? s.display_name ?? '').slice(0, 140) : '');
const when = (iso: string) => new Date(iso).toLocaleString('en');

export default function Moderation() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : 'queue';
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v === null ? next.delete(k) : next.set(k, v);
    setParams(next, { replace: true });
  };
  const selected = params.get('type') && params.get('id') ? { type: params.get('type') as TargetType, id: params.get('id')! } : null;

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Moderation</h1>
          <p className="muted">Player reports, grouped by item. Every action needs a reason and can be undone.</p>
        </div>
      </div>
      <div className="filter-presets" role="tablist" aria-label="Moderation views" style={{ marginBottom: 16 }}>
        <Button variant="secondary" size="sm" role="tab" aria-selected={tab === 'queue'} aria-pressed={tab === 'queue'} onClick={() => set({ tab: null })}>Report queue</Button>
        <Button variant="secondary" size="sm" role="tab" aria-selected={tab === 'history'} aria-pressed={tab === 'history'} onClick={() => set({ tab: 'history' })}>History</Button>
      </div>
      <div className="admin-split">
        <div className="admin-split__list">
          {tab === 'queue' ? (
            <Queue filter={params.get('filter') as TargetType | null} setFilter={(f) => set({ filter: f })} onOpen={(t, id) => set({ type: t, id })} selected={selected} />
          ) : (
            <History owner={params.get('owner')} clearOwner={() => set({ owner: null })} onOpen={(t, id) => set({ type: t, id })} />
          )}
        </div>
        {selected && <ItemPanel key={`${selected.type}:${selected.id}`} type={selected.type} id={selected.id} onClose={() => set({ type: null, id: null })} />}
      </div>
    </div>
  );
}

function Queue({ filter, setFilter, onOpen, selected }: { filter: TargetType | null; setFilter: (f: string | null) => void; onOpen: (t: TargetType, id: string) => void; selected: { type: string; id: string } | null }) {
  const { request } = useAdminAuth();
  const [data, setData] = useState<{ total: number; counts: Record<string, number>; items: QueueItem[] } | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const q = new URLSearchParams({ limit: '20', offset: String(offset) });
    if (filter) q.set('type', filter);
    request<{ total: number; counts: Record<string, number>; items: QueueItem[] }>('GET', `/api/admin/moderation/queue?${q}`).then(
      (d) => { setData(d); setError(null); },
      (err) => setError(err instanceof Error ? err.message : 'Could not load the queue.')
    );
  }, [request, filter, offset, tick]);

  // Refresh when an item is handled in the panel.
  useEffect(() => {
    const h = () => setTick((n) => n + 1);
    window.addEventListener('moderation:changed', h);
    return () => window.removeEventListener('moderation:changed', h);
  }, []);

  if (error && !data) return <Notice tone="error" title="Could not load the queue">{error}</Notice>;
  if (!data) return <Spinner label="Loading reports…" />;
  return (
    <>
      <div className="filter-presets" style={{ marginBottom: 12 }}>
        {([null, 'post', 'comment', 'user'] as const).map((t) => (
          <Button key={t ?? 'all'} variant="ghost" size="sm" aria-pressed={filter === t} onClick={() => { setOffset(0); setFilter(t); }}>
            {t ? `${NOUN[t]}s (${data.counts[t] ?? 0})` : 'All'}
          </Button>
        ))}
      </div>
      {data.items.length === 0 ? (
        <p className="muted">No open reports. 🎉</p>
      ) : (
        <div className="sc-table-wrap">
          <table className="sc-table audit-table" data-table="queue">
            <caption className="sc-visually-hidden">Open reports</caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Author</th>
                <th scope="col" className="sc-num">Reports</th>
                <th scope="col">Reasons</th>
                <th scope="col">First reported</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={`${i.target_type}:${i.target_id}`} className={selected?.type === i.target_type && selected?.id === i.target_id ? 'is-selected' : undefined}>
                  <td>
                    <Badge>{NOUN[i.target_type]}</Badge>{' '}
                    <button type="button" className="link-button" onClick={() => onOpen(i.target_type, i.target_id)}>
                      {excerptOf(i.snapshot) || '(no text)'}
                    </button>
                  </td>
                  <td>{i.owner_name || 'Runner'}</td>
                  <td className="sc-num">{i.reports}{i.reporters !== i.reports ? ` (${i.reporters} people)` : ''}</td>
                  <td className="small">{i.reasons.map((r) => REASON[r] || r).join(', ')}</td>
                  <td className="small">{when(i.first_reported_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.total > 20 && (
        <nav className="pager" aria-label="Queue pages">
          <Button variant="secondary" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Previous</Button>
          <span className="muted small">{offset + 1}–{Math.min(offset + 20, data.total)} of {data.total}</span>
          <Button variant="secondary" size="sm" disabled={offset + 20 >= data.total} onClick={() => setOffset(offset + 20)}>Next</Button>
        </nav>
      )}
    </>
  );
}

function History({ owner, clearOwner, onOpen }: { owner: string | null; clearOwner: () => void; onOpen: (t: TargetType, id: string) => void }) {
  const { request } = useAdminAuth();
  const [rows, setRows] = useState<HistoryItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (from: string | null) => {
    setLoading(true);
    const q = new URLSearchParams({ limit: '25' });
    if (owner) q.set('owner', owner);
    if (from) q.set('before', from);
    try {
      const r = await request<{ items: HistoryItem[]; nextCursor: string | null }>('GET', `/api/admin/moderation/actions?${q}`);
      setRows((prev) => (from ? [...prev, ...r.items] : r.items));
      setCursor(r.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load history.');
    } finally {
      setLoading(false);
    }
  }, [request, owner]);
  useEffect(() => { load(null); }, [load]);

  if (error && rows.length === 0) return <Notice tone="error" title="Could not load history">{error}</Notice>;
  return (
    <>
      {owner && (
        <p className="small" style={{ marginBottom: 12 }}>
          One player’s history. <button type="button" className="link-button small" onClick={clearOwner}>Show everyone</button>
        </p>
      )}
      {loading && rows.length === 0 ? <Spinner label="Loading history…" /> : rows.length === 0 ? <p className="muted">No moderation actions yet.</p> : (
        <div className="sc-table-wrap">
          <table className="sc-table audit-table" data-table="mod-history">
            <caption className="sc-visually-hidden">Moderation history</caption>
            <thead>
              <tr><th scope="col">When</th><th scope="col">Action</th><th scope="col">Author</th><th scope="col">By</th><th scope="col">Reason</th></tr>
            </thead>
            <tbody>
              {rows.map((h) => (
                <tr key={h.id}>
                  <td className="small">{when(h.created_at)}</td>
                  <td>
                    <button type="button" className="link-button" onClick={() => onOpen(h.target_type, h.target_id)}>{ACTION_LABEL[h.action] || h.action}</button>
                    {h.restored && <> <Badge tone="info">restored</Badge></>}
                    {h.excerpt && <div className="muted small">{h.excerpt}</div>}
                  </td>
                  <td>{h.owner_name || '—'}</td>
                  <td className="small">{h.actor_name} <span className="muted">({roleLabel(h.actor_role)})</span></td>
                  <td className="small audit-reason">{h.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && cursor && <div className="cta-row"><Button variant="secondary" onClick={() => load(cursor)} disabled={loading}>Load more</Button></div>}
    </>
  );
}

interface ItemDetail {
  type: TargetType;
  id: string;
  live: Record<string, any> | null;
  reports: { id: number; reporter_name: string | null; reason: string; details: string | null; status: string; created_at: string; snapshot: Record<string, any> }[];
  actions: { id: number; action: string; actor_name: string | null; reason: string; created_at: string; restored: boolean }[];
  author: { id: string; display_name: string | null; admin_role: string | null; status: string | null; actions_against: number; open_reports_against: number } | null;
  allowedActions: string[];
  canAct: boolean;
}

function ItemPanel({ type, id, onClose }: { type: TargetType; id: string; onClose: () => void }) {
  const { request } = useAdminAuth();
  const [d, setD] = useState<ItemDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const reload = useCallback(() => {
    request<ItemDetail>('GET', `/api/admin/moderation/item?type=${type}&id=${encodeURIComponent(id)}`).then(setD, (err) => setError(err instanceof Error ? err.message : 'Could not load this item.'));
  }, [request, type, id]);
  useEffect(reload, [reload]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    if (reason.trim().length < 3) return setMsg('Give a reason of at least 3 characters.');
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg(`${label}: done.`);
      setReason('');
      window.dispatchEvent(new Event('moderation:changed'));
      reload();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <aside className="admin-split__panel"><Notice tone="error">{error}</Notice></aside>;
  if (!d) return <aside className="admin-split__panel"><Spinner label="Loading…" /></aside>;
  const reported = d.reports[0]?.snapshot;
  const openReports = d.reports.filter((r) => r.status === 'open').length;

  return (
    <aside className="admin-split__panel" aria-label={`${NOUN[type]} under review`}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{NOUN[type]} by {d.author?.display_name || 'Runner'}</h2>
          <div className="panel-badges">
            <Badge tone={openReports ? 'warning' : 'neutral'}>{openReports} open report(s)</Badge>
            {!d.live && <Badge>No longer exists</Badge>}
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">✕</Button>
      </div>

      <section className="panel-section">
        <h3>{d.live ? 'Current content' : 'Content as reported'}</h3>
        <ContentView type={type} data={d.live || reported} />
        {d.live && reported && excerptOf(reported) !== excerptOf(d.live) && (
          <>
            <h3 style={{ marginTop: 12 }}>As reported</h3>
            <ContentView type={type} data={reported} />
          </>
        )}
      </section>

      {d.author && (
        <section className="panel-section">
          <h3>Author</h3>
          <p className="small">
            {d.author.display_name || 'Runner'}{d.author.admin_role ? ` · ${roleLabel(d.author.admin_role)}` : ''} · status {d.author.status || 'active'} ·{' '}
            {d.author.actions_against} past action(s) · {d.author.open_reports_against} open report(s)
          </p>
          <p className="small panel-links">
            <Link to={`/moderation?tab=history&owner=${encodeURIComponent(d.author.id)}`}>Author’s moderation history</Link>
            <Link to="/users">Suspend or ban in Users</Link>
          </p>
        </section>
      )}

      <section className="panel-section">
        <h3>Reports ({d.reports.length})</h3>
        <ul className="history" data-list="reports">
          {d.reports.map((r) => (
            <li key={r.id}>
              <strong>{REASON[r.reason] || r.reason}</strong> <span className="muted small">by {r.reporter_name || 'a player'} · {when(r.created_at)} · {r.status}</span>
              {r.details && <div className="small">“{r.details}”</div>}
            </li>
          ))}
        </ul>
      </section>

      {d.canAct ? (
        <section className="panel-section" aria-labelledby="mod-act">
          <h3 id="mod-act">Take action</h3>
          <div className="sc-field">
            <label className="sc-label" htmlFor="mod-reason">Reason <span className="muted small">(required, saved in the audit log)</span></label>
            <textarea id="mod-reason" className="sc-textarea" style={{ minHeight: 60 }} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {msg && <p className="small" role="status">{msg}</p>}
          <div className="cta-row" style={{ marginTop: 8 }}>
            {d.allowedActions.filter((a) => (a === 'dismiss' ? openReports > 0 : !!d.live)).map((a) => (
              <Button
                key={a}
                size="sm"
                variant={a === 'dismiss' ? 'secondary' : 'primary'}
                className={a === 'dismiss' ? undefined : 'btn-danger-solid'}
                disabled={busy}
                onClick={() => {
                  if (a !== 'dismiss' && !window.confirm(`${ACTION_LABEL[a]}? It can be restored later from the history.`)) return;
                  run(ACTION_LABEL[a], () => request('POST', '/api/admin/moderation/actions', { body: { targetType: type, targetId: id, action: a, reason: reason.trim() } }));
                }}
              >
                {ACTION_LABEL[a]}
              </Button>
            ))}
          </div>
        </section>
      ) : (
        <p className="muted small">This belongs to an account with an equal or higher role than yours.</p>
      )}

      {d.actions.length > 0 && (
        <section className="panel-section">
          <h3>Actions on this {NOUN[type].toLowerCase()}</h3>
          <ul className="history" data-list="item-actions">
            {d.actions.map((a) => (
              <li key={a.id}>
                <strong>{ACTION_LABEL[a.action] || a.action}</strong> <span className="muted small">by {a.actor_name} · {when(a.created_at)}</span>
                <div className="small">“{a.reason}”</div>
                {d.canAct && !a.restored && !['dismiss', 'restore'].includes(a.action) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => run('Restore', () => request('POST', `/api/admin/moderation/actions/${a.id}/restore`, { body: { reason: reason.trim() } }))}
                  >
                    Restore
                  </Button>
                )}
                {a.restored && <Badge tone="info">restored</Badge>}
              </li>
            ))}
          </ul>
          <p className="muted small">Restoring uses the reason field above.</p>
        </section>
      )}
    </aside>
  );
}

function ContentView({ type, data }: { type: TargetType; data: Record<string, any> | null | undefined }) {
  if (!data) return <p className="muted small">Nothing to show.</p>;
  if (type === 'user') {
    return (
      <dl className="panel-dl">
        <dt>Name</dt><dd>{data.display_name || '—'}</dd>
        <dt>Bio</dt><dd>{data.bio || '—'}</dd>
        <dt>Picture</dt><dd>{data.avatar ? (String(data.avatar).startsWith('https://') ? <a href={data.avatar} target="_blank" rel="noreferrer">open</a> : 'inline image') : '—'}</dd>
        <dt>Cover</dt><dd>{data.cover ? (String(data.cover).startsWith('https://') ? <a href={data.cover} target="_blank" rel="noreferrer">open</a> : 'inline image') : '—'}</dd>
      </dl>
    );
  }
  return (
    <div className="mod-content" data-content>
      <p className="post__body">{data.content || <span className="muted">(no text)</span>}</p>
      {data.image_url && String(data.image_url).startsWith('https://') && <img src={data.image_url} alt="Reported attachment" className="mod-image" loading="lazy" />}
      {type === 'post' && data.likes !== undefined && <p className="muted small">{data.likes} likes · {data.comments} comments</p>}
    </div>
  );
}
