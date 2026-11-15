import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Notice, Spinner } from '@strideclash/ui';
import { roleLabel } from '../adminApi';
import { useAdminAuth } from '../context/AdminAuthContext';

interface AuditRow {
  id: number;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_name: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  ip: string | null;
  created_at: string;
}

const ACTIONS = [
  { value: '', label: 'All actions' },
  { value: 'admin.', label: 'Sign-ins and denied attempts' },
  { value: 'user.', label: 'Account changes' },
  { value: 'role.', label: 'Role changes' },
  { value: 'territory.', label: 'Zones' },
  { value: 'push.', label: 'Push notifications' },
  { value: 'announcement.', label: 'Announcements' },
  { value: 'location.', label: 'Location data access' },
];

export default function AuditLog() {
  const { request } = useAdminAuth();
  const [action, setAction] = useState('');
  const [actor, setActor] = useState('');
  const [target, setTarget] = useState('');
  const [filters, setFilters] = useState({ action: '', actor: '', target: '' });
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(
    async (from: string | null) => {
      setLoading(true);
      setError(null);
      const p = new URLSearchParams({ limit: '30' });
      if (filters.action) p.set('action', filters.action);
      if (filters.actor) p.set('actor', filters.actor);
      if (filters.target) p.set('target', filters.target);
      if (from) p.set('before', from);
      try {
        const r = await request<{ items: AuditRow[]; nextCursor: string | null }>('GET', `/api/admin/audit?${p}`);
        setRows((prev) => (from ? [...prev, ...r.items] : r.items));
        setCursor(r.nextCursor);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load the audit log.');
      } finally {
        setLoading(false);
      }
    },
    [request, filters]
  );

  useEffect(() => {
    load(null);
  }, [load]);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    setFilters({ action, actor: actor.trim(), target: target.trim() });
  };

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Audit log</h1>
          <p className="muted">Every admin action, newest first. Entries cannot be edited or deleted.</p>
        </div>
      </div>
      <form className="admin-filters" onSubmit={apply}>
        <label className="sc-visually-hidden" htmlFor="audit-action">Action</label>
        <select id="audit-action" className="sc-select" value={action} onChange={(e) => setAction(e.target.value)}>
          {ACTIONS.map((a) => (
            <option key={a.value} value={a.value}>{a.label}</option>
          ))}
        </select>
        <label className="sc-visually-hidden" htmlFor="audit-actor">Admin user ID</label>
        <input id="audit-actor" className="sc-input" placeholder="Admin user ID" value={actor} onChange={(e) => setActor(e.target.value)} />
        <label className="sc-visually-hidden" htmlFor="audit-target">Target ID</label>
        <input id="audit-target" className="sc-input" placeholder="Target user ID" value={target} onChange={(e) => setTarget(e.target.value)} />
        <Button type="submit">Filter</Button>
      </form>

      {error && rows.length === 0 ? (
        <Notice tone="error" title="Could not load the audit log">{error}</Notice>
      ) : loading && rows.length === 0 ? (
        <Spinner label="Loading the audit log…" />
      ) : rows.length === 0 ? (
        <p className="muted">No entries match.</p>
      ) : (
        <div className="sc-table-wrap">
          <table className="sc-table audit-table">
            <caption className="sc-visually-hidden">Admin audit log</caption>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">Action</th>
                <th scope="col">Target</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-audit-id={r.id}>
                  <td className="small">{new Date(r.created_at).toLocaleString('en')}</td>
                  <td>
                    {r.actor_name || (r.actor_role === 'system' ? 'System (CLI)' : r.actor_id || '—')}
                    <div className="muted small">{r.actor_role === 'system' ? '' : roleLabel(r.actor_role)}</div>
                  </td>
                  <td>
                    <code>{r.action}</code>
                    {Object.keys(r.details || {}).length > 0 && (
                      <div>
                        <button type="button" className="link-button small" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                          {open === r.id ? 'Hide details' : 'Details'}
                        </button>
                        {open === r.id && <pre className="audit-details">{JSON.stringify(r.details, null, 2)}</pre>}
                      </div>
                    )}
                  </td>
                  <td className="small">
                    {r.target_name || r.target_id || '—'}
                    {r.target_type && <div className="muted">{r.target_type}</div>}
                  </td>
                  <td className="small audit-reason">{r.reason || <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && (
        <div className="cta-row">
          {loading ? <Spinner label="Loading…" /> : cursor ? <Button variant="secondary" onClick={() => load(cursor)}>Load older entries</Button> : <span className="muted small">Start of the log.</span>}
        </div>
      )}
    </div>
  );
}
