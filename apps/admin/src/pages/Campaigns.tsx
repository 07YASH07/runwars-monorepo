import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Badge, Button, Notice, Spinner } from '@strideclash/ui';
import { useAdminAuth } from '../context/AdminAuthContext';
import { fmtInt } from '../analytics/shared';

interface Audience {
  activeDays?: number;
  minLevel?: number;
  seasonId?: number;
}

interface Preview {
  recipients: number;
  push_targets: number;
  pushDisabled: boolean;
}

interface Campaign {
  id: number;
  title: string;
  body: string;
  link: string | null;
  audience: Audience;
  recipients: number;
  push_targets: number;
  push_sent: number;
  push_failed: number;
  read_count: number;
  created_by_name: string | null;
  created_at: string;
}

function describe(a: Audience, seasons: { id: number; name: string }[]) {
  const parts: string[] = [];
  if (a.activeDays) parts.push(`active in the last ${a.activeDays} days`);
  if (a.minLevel) parts.push(`level ${a.minLevel}+`);
  if (a.seasonId) parts.push(`played in ${seasons.find((s) => s.id === a.seasonId)?.name || `season #${a.seasonId}`}`);
  return parts.length ? `Players ${parts.join(', ')}` : 'All active players';
}

export default function Campaigns() {
  const { request } = useAdminAuth();
  const [seasons, setSeasons] = useState<{ id: number; name: string }[]>([]);
  const [activeDays, setActiveDays] = useState('');
  const [minLevel, setMinLevel] = useState('');
  const [seasonId, setSeasonId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [history, setHistory] = useState<Campaign[] | null>(null);

  const audience: Audience = {
    ...(activeDays ? { activeDays: Number(activeDays) } : {}),
    ...(minLevel ? { minLevel: Number(minLevel) } : {}),
    ...(seasonId ? { seasonId: Number(seasonId) } : {}),
  };
  const audienceKey = JSON.stringify(audience);

  const loadHistory = useCallback(() => {
    request<{ items: Campaign[] }>('GET', '/api/admin/campaigns?limit=20').then((r) => setHistory(r.items), () => setHistory([]));
  }, [request]);
  useEffect(loadHistory, [loadHistory]);
  // Seasons for the audience picker (the list is public).
  useEffect(() => {
    request<{ items: { id: number; name: string }[] }>('GET', '/api/seasons').then((r) => setSeasons(r.items || []), () => {});
  }, [request]);

  // Live recipient count whenever the audience changes.
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
    const t = setTimeout(() => {
      request<Preview>('POST', '/api/admin/campaigns/preview', { body: { audience: JSON.parse(audienceKey) } }).then(setPreview, (err) =>
        setPreviewError(err instanceof Error ? err.message : 'Could not count the audience.')
      );
    }, 250);
    return () => clearTimeout(t);
  }, [request, audienceKey]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (title.trim().length < 3 || body.trim().length < 3) return setMsg({ tone: 'error', text: 'Write a title and a message (at least 3 characters each).' });
    if (!preview) return setMsg({ tone: 'error', text: 'Wait for the recipient count first.' });
    if (!window.confirm(`Send “${title.trim()}” to ${preview.recipients} players?`)) return;
    setBusy(true);
    try {
      const r = await request<{ recipients: number; pushTargets: number; pushSent: number; pushDisabled: boolean }>('POST', '/api/admin/campaigns', {
        body: { title: title.trim(), body: body.trim(), link: link.trim() || undefined, audience, expectedRecipients: preview.recipients },
      });
      setMsg({
        tone: 'info',
        text: `Sent to ${fmtInt(r.recipients)} players in the app. ${r.pushDisabled ? `Push is switched off on this server (${fmtInt(r.pushTargets)} devices would have been notified).` : `Push delivered to ${fmtInt(r.pushSent)} of ${fmtInt(r.pushTargets)} devices.`}`,
      });
      setTitle('');
      setBody('');
      setLink('');
      loadHistory();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not send the campaign.' });
      // The audience may have changed: refresh the count.
      request<Preview>('POST', '/api/admin/campaigns/preview', { body: { audience } }).then(setPreview, () => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="admin-title">Campaigns</h1>
          <p className="muted">Send a message to a group of players: it appears in their in-app inbox, and as a push notification on devices that allow it.</p>
        </div>
      </div>

      <form className="sc-card campaign-form" onSubmit={send} aria-label="New campaign">
        <h2 className="section-title">Audience</h2>
        <div className="season-dates">
          <div className="sc-field">
            <label className="sc-label" htmlFor="aud-active">Active in the last … days</label>
            <input id="aud-active" className="sc-input" type="number" min={1} max={365} placeholder="Any" value={activeDays} onChange={(e) => setActiveDays(e.target.value)} />
          </div>
          <div className="sc-field">
            <label className="sc-label" htmlFor="aud-level">Minimum level</label>
            <input id="aud-level" className="sc-input" type="number" min={2} max={100} placeholder="Any" value={minLevel} onChange={(e) => setMinLevel(e.target.value)} />
          </div>
          <div className="sc-field">
            <label className="sc-label" htmlFor="aud-season">Played in season</label>
            <select id="aud-season" className="sc-select" value={seasonId} onChange={(e) => setSeasonId(e.target.value)}>
              <option value="">Any</option>
              {seasons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        </div>
        <p className="small" aria-live="polite" data-preview>
          {describe(audience, seasons)}:{' '}
          {previewError ? <span className="sc-field-error">{previewError}</span> : !preview ? 'counting…' : (
            <strong>{fmtInt(preview.recipients)} players ({fmtInt(preview.push_targets)} with push enabled)</strong>
          )}
          {preview?.pushDisabled && <> <Badge tone="warning">push off on this server</Badge></>}
        </p>

        <h2 className="section-title" style={{ marginTop: 16 }}>Message</h2>
        <div className="sc-field">
          <label className="sc-label" htmlFor="camp-title">Title</label>
          <input id="camp-title" className="sc-input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="sc-field">
          <label className="sc-label" htmlFor="camp-body">Message</label>
          <textarea id="camp-body" className="sc-textarea" maxLength={500} value={body} onChange={(e) => setBody(e.target.value)} />
          <span className="muted small">{body.length}/500</span>
        </div>
        <div className="sc-field">
          <label className="sc-label" htmlFor="camp-link">Link <span className="muted small">(optional page on the website, e.g. /leaderboard)</span></label>
          <input id="camp-link" className="sc-input" maxLength={200} value={link} onChange={(e) => setLink(e.target.value)} />
        </div>
        {msg && <Notice tone={msg.tone === 'error' ? 'error' : 'info'}>{msg.text}</Notice>}
        <div className="cta-row">
          <Button type="submit" disabled={busy || !preview || preview.recipients === 0}>
            {busy ? 'Sending…' : preview ? `Send to ${fmtInt(preview.recipients)} players` : 'Send'}
          </Button>
        </div>
        <p className="muted small">Only active (not suspended or banned) players are included. Every campaign is recorded in the audit log.</p>
      </form>

      <section className="dash-section" style={{ marginTop: 28 }}>
        <h2 className="section-title">History</h2>
        {!history ? <Spinner label="Loading history…" /> : history.length === 0 ? <p className="muted">No campaigns sent yet.</p> : (
          <div className="sc-table-wrap">
            <table className="sc-table audit-table" data-table="campaigns">
              <caption className="sc-visually-hidden">Sent campaigns</caption>
              <thead>
                <tr>
                  <th scope="col">Sent</th>
                  <th scope="col">Campaign</th>
                  <th scope="col">Audience</th>
                  <th scope="col" className="sc-num">Recipients</th>
                  <th scope="col" className="sc-num">Read</th>
                  <th scope="col" className="sc-num">Push</th>
                </tr>
              </thead>
              <tbody>
                {history.map((c) => (
                  <tr key={c.id}>
                    <td className="small">{new Date(c.created_at).toLocaleString('en')}<div className="muted">{c.created_by_name}</div></td>
                    <td><strong>{c.title}</strong><div className="muted small">{c.body}</div></td>
                    <td className="small">{describe(c.audience || {}, seasons)}</td>
                    <td className="sc-num">{fmtInt(c.recipients)}</td>
                    <td className="sc-num">{fmtInt(c.read_count)}</td>
                    <td className="sc-num small">{fmtInt(c.push_sent)} / {fmtInt(c.push_targets)}{c.push_failed ? ` (${fmtInt(c.push_failed)} failed)` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
