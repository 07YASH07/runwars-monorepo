import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Badge, Button, Card, Grid, Notice, Spinner, StatTile } from '@strideclash/ui';
import { Link } from 'react-router-dom';
import { ROLE_OPTIONS, roleLabel } from '../adminApi';
import { useAdminAuth } from '../context/AdminAuthContext';

interface UserRow {
  id: string;
  email?: string;
  display_name: string | null;
  character_type: string | null;
  color: string | null;
  admin_role: string | null;
  status: string;
  status_reason: string | null;
  created_at: string | null;
  total_runs: number;
  total_distance: number;
  total_zones: number;
}

interface UserDetail extends UserRow {
  bio: string | null;
  coins: number;
  status_changed_at: string | null;
  status_changed_by: string | null;
  has_password: boolean;
  has_push_token: boolean;
  total_area: number;
  total_posts: number;
  followers: number;
  following: number;
}

interface HistoryEntry {
  id: number;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  reason: string | null;
  created_at: string;
}

const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const dateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en') : '—');

export function StatusBadge({ status }: { status: string }) {
  const tone = status === 'active' ? 'success' : status === 'suspended' ? 'warning' : 'neutral';
  return (
    <Badge tone={tone} className={status === 'banned' ? 'badge-banned' : undefined}>
      {status}
    </Badge>
  );
}

export default function Users() {
  const { request, can } = useAdminAuth();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const [rows, setRows] = useState<UserRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(
    async (from: string | null) => {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({ limit: '25' });
      if (query) params.set('q', query);
      if (status) params.set('status', status);
      if (role) params.set('role', role);
      if (from) params.set('before', from);
      try {
        const r = await request<{ items: UserRow[]; nextCursor: string | null }>('GET', `/api/admin/users?${params}`);
        setRows((prev) => (from ? [...prev, ...r.items] : r.items));
        setCursor(r.nextCursor);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load users.');
      } finally {
        setLoading(false);
      }
    },
    [request, query, status, role]
  );

  useEffect(() => {
    load(null);
  }, [load]);

  const search = (e: FormEvent) => {
    e.preventDefault();
    setQuery(q.trim());
  };

  const showEmail = can('users.read_private');

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Users</h1>
          <p className="muted">Look up accounts, change their status and manage admin roles.</p>
        </div>
      </div>

      <form className="admin-filters" onSubmit={search} role="search">
        <label className="sc-visually-hidden" htmlFor="user-search">
          Search users
        </label>
        <input
          id="user-search"
          className="sc-input"
          placeholder={showEmail ? 'Name, email or user ID' : 'Name or user ID'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="sc-visually-hidden" htmlFor="status-filter">
          Status
        </label>
        <select id="status-filter" className="sc-select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="banned">Banned</option>
        </select>
        <label className="sc-visually-hidden" htmlFor="role-filter">
          Role
        </label>
        <select id="role-filter" className="sc-select" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Players and staff</option>
          <option value="any">Staff only</option>
          {ROLE_OPTIONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
        <Button type="submit">Search</Button>
      </form>

      <div className="admin-split">
        <div className="admin-split__list">
          {error && rows.length === 0 ? (
            <Notice tone="error" title="Could not load users" action={<Button variant="secondary" size="sm" onClick={() => load(null)}>Try again</Button>}>
              {error}
            </Notice>
          ) : loading && rows.length === 0 ? (
            <Spinner label="Loading users…" />
          ) : rows.length === 0 ? (
            <p className="muted">No users match.</p>
          ) : (
            <div className="sc-table-wrap">
              <table className="sc-table admin-users-table">
                <caption className="sc-visually-hidden">Users</caption>
                <thead>
                  <tr>
                    <th scope="col">Player</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="sc-num">Activities</th>
                    <th scope="col" className="sc-num">Distance</th>
                    <th scope="col">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => (
                    <tr key={u.id} className={selected === u.id ? 'is-selected' : undefined} data-user-id={u.id}>
                      <td>
                        <button type="button" className="link-button" onClick={() => setSelected(u.id)}>
                          {u.display_name || 'Runner'}
                        </button>
                        {u.email && <div className="muted small">{u.email}</div>}
                      </td>
                      <td>{u.admin_role ? <Badge tone="info">{roleLabel(u.admin_role)}</Badge> : <span className="muted small">Player</span>}</td>
                      <td>
                        <StatusBadge status={u.status} />
                      </td>
                      <td className="sc-num">{u.total_runs}</td>
                      <td className="sc-num">{km(u.total_distance)}</td>
                      <td>{date(u.created_at)}</td>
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
        {selected && (
          <UserPanel
            key={selected}
            id={selected}
            onClose={() => setSelected(null)}
            onChanged={(patch) => setRows((prev) => prev.map((r) => (r.id === selected ? { ...r, ...patch } : r)))}
            onDeleted={() => {
              setRows((prev) => prev.filter((r) => r.id !== selected));
              setSelected(null);
            }}
          />
        )}
      </div>
    </div>
  );
}

function UserPanel({
  id,
  onClose,
  onChanged,
  onDeleted,
}: {
  id: string;
  onClose: () => void;
  onChanged: (patch: Partial<UserRow>) => void;
  onDeleted: () => void;
}) {
  const { request, can, admin } = useAdminAuth();
  const [data, setData] = useState<{ user: UserDetail; history?: HistoryEntry[]; canManage: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const r = await request<{ user: UserDetail; history?: HistoryEntry[]; canManage: boolean }>('GET', `/api/admin/users/${encodeURIComponent(id)}`);
      setData(r);
      setError(null);
      onChanged({ status: r.user.status, admin_role: r.user.admin_role, display_name: r.user.display_name });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this user.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, id]);

  useEffect(() => {
    reload();
  }, [reload]);

  if (error) return <aside className="admin-split__panel"><Notice tone="error">{error}</Notice></aside>;
  if (!data) return <aside className="admin-split__panel"><Spinner label="Loading account…" /></aside>;

  const u = data.user;
  const isSelf = admin?.id === u.id;
  const done = async (msg: string) => {
    setNotice(msg);
    await reload();
  };

  return (
    <aside className="admin-split__panel" aria-label={`Account ${u.display_name || u.id}`}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{u.display_name || 'Runner'}</h2>
          <div className="panel-badges">
            <StatusBadge status={u.status} />
            {u.admin_role && <Badge tone="info">{roleLabel(u.admin_role)}</Badge>}
            {isSelf && <Badge>You</Badge>}
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close account details">
          ✕
        </Button>
      </div>
      <dl className="panel-dl">
        <dt>User ID</dt>
        <dd><code>{u.id}</code></dd>
        {u.email !== undefined && (
          <>
            <dt>Email</dt>
            <dd>{u.email || '—'}</dd>
          </>
        )}
        <dt>Sign-in</dt>
        <dd>{u.has_password ? 'Email and password' : 'Google only'}</dd>
        <dt>Joined</dt>
        <dd>{date(u.created_at)}</dd>
        {u.status !== 'active' && (
          <>
            <dt>Status reason</dt>
            <dd>{u.status_reason || '—'} <span className="muted small">({dateTime(u.status_changed_at)})</span></dd>
          </>
        )}
      </dl>
      {(can('runs.review') || can('battles.read') || can('content.moderate')) && (
        <p className="small panel-links">
          {can('runs.review') && <Link to={`/activities?status=all&user=${encodeURIComponent(u.id)}`}>Review activities</Link>}
          {can('battles.read') && <Link to={`/battles?dispute=any&player=${encodeURIComponent(u.id)}`}>Battles</Link>}
          {can('content.moderate') && <Link to={`/moderation?tab=history&owner=${encodeURIComponent(u.id)}`}>Moderation history</Link>}
        </p>
      )}
      <Grid min={120} className="panel-stats">
        <StatTile label="Activities" value={u.total_runs} />
        <StatTile label="Distance" value={km(u.total_distance)} />
        <StatTile label="Zones" value={u.total_zones} />
        <StatTile label="Posts" value={u.total_posts} />
      </Grid>

      {notice && (
        <div role="status" style={{ marginBottom: 12 }}>
          <Notice title="Done">{notice}</Notice>
        </div>
      )}

      {!data.canManage && !isSelf && (
        <p className="muted small">This account has an equal or higher role than yours, so you can view it but not change it.</p>
      )}
      {data.canManage && can('users.status') && <StatusControl user={u} onDone={done} />}
      {(data.canManage || isSelf) && can('users.edit') && <EditControl user={u} onDone={done} />}
      {!isSelf && can('roles.manage') && <RoleControl user={u} onDone={done} />}
      {data.canManage && can('users.delete') && <DeleteControl user={u} onDeleted={onDeleted} />}

      {data.history && (
        <section className="panel-section">
          <h3>Admin history</h3>
          {data.history.length === 0 ? (
            <p className="muted small">No admin actions on this account yet.</p>
          ) : (
            <ul className="history">
              {data.history.map((h) => (
                <li key={h.id}>
                  <strong>{h.action}</strong> <span className="muted small">by {roleLabel(h.actor_role)} · {dateTime(h.created_at)}</span>
                  {h.reason && <div className="small">“{h.reason}”</div>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </aside>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function ReasonField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="sc-field">
      <label className="sc-label" htmlFor={id}>
        Reason <span className="muted small">(required, saved in the audit log)</span>
      </label>
      <textarea id={id} className="sc-textarea" style={{ minHeight: 64 }} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function StatusControl({ user, onDone }: { user: UserDetail; onDone: (msg: string) => Promise<void> }) {
  const { request } = useAdminAuth();
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const set = (status: string) =>
    run(async () => {
      if (reason.trim().length < 3) throw new Error('Give a reason of at least 3 characters.');
      await request('POST', `/api/admin/users/${encodeURIComponent(user.id)}/status`, { body: { status, reason: reason.trim() } });
      setReason('');
      await onDone(`Account is now ${status}.`);
    });
  return (
    <section className="panel-section" aria-labelledby="status-h">
      <h3 id="status-h">Account status</h3>
      <ReasonField id="status-reason" value={reason} onChange={setReason} />
      {error && <p className="sc-field-error" role="alert">{error}</p>}
      <div className="cta-row" style={{ marginTop: 0 }}>
        {user.status !== 'active' && <Button size="sm" disabled={busy} onClick={() => set('active')}>Reactivate</Button>}
        {user.status !== 'suspended' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => set('suspended')}>Suspend</Button>}
        {user.status !== 'banned' && <Button size="sm" variant="secondary" className="btn-danger-outline" disabled={busy} onClick={() => set('banned')}>Ban</Button>}
      </div>
      <p className="muted small">Suspended and banned players cannot sign in, post or record activities. Their existing data is kept.</p>
    </section>
  );
}

function EditControl({ user, onDone }: { user: UserDetail; onDone: (msg: string) => Promise<void> }) {
  const { request } = useAdminAuth();
  const [name, setName] = useState(user.display_name || '');
  const [bio, setBio] = useState(user.bio || '');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const save = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (reason.trim().length < 3) throw new Error('Give a reason of at least 3 characters.');
      await request('POST', '/api/admin/user/update', { body: { userId: user.id, displayName: name.trim(), bio, reason: reason.trim() } });
      setReason('');
      await onDone('Profile updated.');
    });
  };
  return (
    <section className="panel-section" aria-labelledby="edit-h">
      <h3 id="edit-h">Profile details</h3>
      <form onSubmit={save}>
        <div className="sc-field">
          <label className="sc-label" htmlFor="edit-name">Display name</label>
          <input id="edit-name" className="sc-input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="sc-field">
          <label className="sc-label" htmlFor="edit-bio">Bio</label>
          <textarea id="edit-bio" className="sc-textarea" style={{ minHeight: 64 }} maxLength={160} value={bio} onChange={(e) => setBio(e.target.value)} />
        </div>
        <ReasonField id="edit-reason" value={reason} onChange={setReason} />
        {error && <p className="sc-field-error" role="alert">{error}</p>}
        <Button type="submit" size="sm" disabled={busy}>Save profile</Button>
      </form>
    </section>
  );
}

function RoleControl({ user, onDone }: { user: UserDetail; onDone: (msg: string) => Promise<void> }) {
  const { request } = useAdminAuth();
  const [role, setRole] = useState(user.admin_role || '');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const save = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (reason.trim().length < 3) throw new Error('Give a reason of at least 3 characters.');
      if (role === 'super_admin' && !window.confirm('Super Admins can do everything, including managing other admins. Continue?')) return;
      await request('POST', `/api/admin/users/${encodeURIComponent(user.id)}/role`, { body: { role: role || null, reason: reason.trim() } });
      setReason('');
      await onDone(role ? `Role set to ${roleLabel(role)}.` : 'Admin role removed.');
    });
  };
  return (
    <section className="panel-section" aria-labelledby="role-h">
      <h3 id="role-h">Admin role</h3>
      <form onSubmit={save}>
        <div className="sc-field">
          <label className="sc-label" htmlFor="role-select">Role</label>
          <select id="role-select" className="sc-select" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">No admin role (player)</option>
            {ROLE_OPTIONS.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
          <span className="sc-hint">{ROLE_OPTIONS.find((r) => r.value === role)?.summary || 'Normal player account.'}</span>
        </div>
        <ReasonField id="role-reason" value={reason} onChange={setReason} />
        {error && <p className="sc-field-error" role="alert">{error}</p>}
        <Button type="submit" size="sm" disabled={busy || role === (user.admin_role || '')}>Save role</Button>
      </form>
    </section>
  );
}

function DeleteControl({ user, onDeleted }: { user: UserDetail; onDeleted: () => void }) {
  const { request } = useAdminAuth();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const expected = user.display_name || user.id;
  if (!open) {
    return (
      <section className="panel-section">
        <Button variant="ghost" size="sm" className="btn-danger-text" onClick={() => setOpen(true)}>Delete account permanently…</Button>
      </section>
    );
  }
  return (
    <section className="panel-section panel-danger" aria-labelledby="del-h">
      <h3 id="del-h">Delete account</h3>
      <p className="small">This permanently deletes the account and all of its activities, zones, posts, comments and follows. It cannot be undone.</p>
      <ReasonField id="del-reason" value={reason} onChange={setReason} />
      <div className="sc-field">
        <label className="sc-label" htmlFor="del-confirm">Type <strong>{expected}</strong> to confirm</label>
        <input id="del-confirm" className="sc-input" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
      {error && <p className="sc-field-error" role="alert">{error}</p>}
      <div className="cta-row" style={{ marginTop: 0 }}>
        <Button
          size="sm"
          className="btn-danger-solid"
          disabled={busy || confirm !== expected || reason.trim().length < 3}
          onClick={() =>
            run(async () => {
              await request('DELETE', `/api/admin/user/${encodeURIComponent(user.id)}`, { body: { reason: reason.trim() } });
              onDeleted();
            })
          }
        >
          Delete permanently
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </section>
  );
}
