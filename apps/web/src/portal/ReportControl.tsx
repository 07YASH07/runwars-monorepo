import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@strideclash/ui';
import { ApiError } from '../api';
import { useAuth } from './auth';
import type { ReportTarget } from './portalApi';

export const REPORT_REASONS = [
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate speech' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'cheating', label: 'Cheating (fake GPS, vehicles)' },
  { value: 'impersonation', label: 'Pretending to be someone else' },
  { value: 'privacy', label: 'Shares private information' },
  { value: 'other', label: 'Something else' },
];

const NOUN: Record<ReportTarget, string> = { post: 'post', comment: 'comment', user: 'profile' };

/** "Report" link that opens a small inline form. Only for signed-in players, never on their own content. */
export function ReportControl({ targetType, targetId, ownerId }: { targetType: ReportTarget; targetId: string; ownerId?: string | null }) {
  const { api, user } = useAuth();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (!api || !user || (ownerId && ownerId === user.id)) return null;
  if (done) return <p className="small report-done" role="status">{done}</p>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason) return setError('Choose a reason.');
    if (reason === 'other' && details.trim().length < 5) return setError('Please describe the problem.');
    setBusy(true);
    setError(null);
    try {
      await api.report(targetType, targetId, reason, details.trim());
      setDone('Thanks — our team will review this report.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setDone('You have already reported this. Our team will review it.');
      else if (err instanceof ApiError && err.status === 503) setError('Reporting isn’t available yet.');
      else setError(err instanceof Error ? err.message : 'Could not send your report.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Button variant="ghost" size="sm" className="report-toggle" onClick={() => setOpen(true)}>
        Report {NOUN[targetType]}
      </Button>
    );
  }

  return (
    <form className="report-form" onSubmit={submit} aria-label={`Report this ${NOUN[targetType]}`}>
      <label className="sc-label" htmlFor={`${id}-reason`}>Why are you reporting this {NOUN[targetType]}?</label>
      <select id={`${id}-reason`} className="sc-select" value={reason} onChange={(e) => setReason(e.target.value)}>
        <option value="">Choose a reason…</option>
        {REPORT_REASONS.map((r) => (
          <option key={r.value} value={r.value}>{r.label}</option>
        ))}
      </select>
      <label className="sc-label" htmlFor={`${id}-details`}>Details <span className="muted small">(optional)</span></label>
      <textarea id={`${id}-details`} className="sc-textarea" style={{ minHeight: 64 }} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
      {error && <p className="sc-field-error" role="alert">{error}</p>}
      <div className="cta-row" style={{ marginTop: 8 }}>
        <Button type="submit" size="sm" disabled={busy}>{busy ? 'Sending…' : 'Send report'}</Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <p className="muted small">The person you report won’t see who reported them.</p>
    </form>
  );
}
