import { useState } from 'react';
import type { FormEvent } from 'react';
import { Badge, Button, Card, Notice, Spinner } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';
import { PlayerLink } from '../components/shared';
import { formatArea, formatDateTime, formatKm } from '../format';
import { usePortal } from './auth';
import type { Battle, BattlePage } from './portalApi';
import { usePaged } from './usePaged';

const DISPUTE_LABEL: Record<string, string> = {
  open: 'Dispute under review',
  upheld: 'Dispute reviewed: result stands',
  overturned: 'Dispute accepted: result overturned',
};

export default function Battles() {
  usePageTitle('My battles');
  const { api } = usePortal();
  const list = usePaged<Battle, BattlePage>((cursor, signal) => api.battles(cursor, 10, signal));
  const [overrides, setOverrides] = useState<Record<number, Partial<Battle>>>({});
  const available = list.first?.available !== false;

  return (
    <>
      <h1 className="portal__title">My battles</h1>
      <p className="muted measure">
        When your zone overlaps a rival’s, the runner with more lifetime distance keeps the ground. If you lost a battle
        and think something was wrong — for example the other player was in a vehicle — you can ask the team to review
        it within 7 days.
      </p>

      {!available ? (
        <Notice title="Battle history isn’t switched on yet">Battles will appear here once the feature is enabled.</Notice>
      ) : list.error && list.items.length === 0 ? (
        <Notice tone="error" title="Could not load your battles" action={<Button variant="secondary" size="sm" onClick={list.retry}>Try again</Button>}>
          {list.error}
        </Notice>
      ) : list.loading && list.items.length === 0 ? (
        <Spinner label="Loading your battles…" />
      ) : list.items.length === 0 ? (
        <Notice title="No battles yet">Battles happen when a zone you claim overlaps another player’s.</Notice>
      ) : (
        <ol className="activity-list">
          {list.items.map((raw) => {
            const b = { ...raw, ...overrides[raw.id] };
            return (
              <li key={b.id} data-battle-id={b.id}>
                <BattleCard battle={b} onDisputed={() => setOverrides((o) => ({ ...o, [b.id]: { dispute_status: 'open', can_dispute: false } }))} />
              </li>
            );
          })}
        </ol>
      )}

      {available && list.items.length > 0 && (
        <div className="cta-row">
          {list.loading ? <Spinner label="Loading more…" /> : list.hasMore ? <Button variant="secondary" onClick={list.loadMore}>Load more</Button> : null}
        </div>
      )}
    </>
  );
}

function BattleCard({ battle: b, onDisputed }: { battle: Battle; onDisputed: () => void }) {
  const { api } = usePortal();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opponent = <PlayerLink id={b.opponent_id} name={b.opponent_name} />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 10) return setError('Please explain what went wrong (at least 10 characters).');
    setBusy(true);
    setError(null);
    try {
      await api.dispute(b.id, text);
      setOpen(false);
      onDisputed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your dispute.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="battle">
      <div className="activity__head">
        <Badge tone={b.i_won ? 'success' : 'warning'}>{b.i_won ? 'Won' : 'Lost'}</Badge>
        <time className="muted small" dateTime={b.created_at}>{formatDateTime(b.created_at)}</time>
      </div>
      <p className="battle__line">
        {b.i_attacked ? <>You attacked {opponent}’s zone</> : <>{opponent} attacked your zone</>}
        {b.my_zone_area ? <span className="muted"> · your zone {formatArea(b.my_zone_area)}</span> : null}
      </p>
      <p className="muted small">
        Lifetime distance: you {formatKm(b.my_value)} · them {formatKm(b.their_value)}
      </p>
      {b.dispute_status !== 'none' && (
        <p className="small">
          <strong>{DISPUTE_LABEL[b.dispute_status]}</strong>
          {b.resolution_note ? <span className="muted"> — “{b.resolution_note}”</span> : null}
        </p>
      )}
      {b.can_dispute && !open && (
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>Dispute this result</Button>
      )}
      {open && (
        <form onSubmit={submit} className="dispute-form">
          <label className="sc-label" htmlFor={`dispute-${b.id}`}>What went wrong?</label>
          <textarea
            id={`dispute-${b.id}`}
            className="sc-textarea"
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="For example: the other player was clearly in a car or on a bike during a run."
          />
          {error && <p className="sc-field-error" role="alert">{error}</p>}
          <div className="cta-row" style={{ marginTop: 10 }}>
            <Button type="submit" size="sm" disabled={busy}>{busy ? 'Sending…' : 'Send dispute'}</Button>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
