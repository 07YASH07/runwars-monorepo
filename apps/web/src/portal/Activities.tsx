import { Badge, Button, Card, Notice, Spinner } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';
import { ACTIVITY_LABEL, formatDateTime, formatDuration, formatKm, formatPace, safeColor } from '../format';
import { usePortal } from './auth';
import type { Activity } from './portalApi';
import { RouteSketch } from './RouteSketch';
import { usePaged } from './usePaged';

export default function Activities() {
  usePageTitle('My activities');
  const { api, user } = usePortal();
  const list = usePaged<Activity>((cursor, signal) => api.runs(cursor, 10, signal));
  const color = safeColor(user.color);

  return (
    <>
      <h1 className="portal__title">My activities</h1>
      <p className="muted measure">
        Every run, walk and ride you have recorded in the app, newest first. Your routes are private — only you can see
        them here.
      </p>

      {list.error && list.items.length === 0 ? (
        <Notice tone="error" title="Could not load your activities" action={<Button variant="secondary" size="sm" onClick={list.retry}>Try again</Button>}>
          {list.error}
        </Notice>
      ) : list.loading && list.items.length === 0 ? (
        <Spinner label="Loading your activities…" />
      ) : list.items.length === 0 ? (
        <Notice title="No activities yet">Record your first run, walk or ride in the StrideClash app and it will appear here.</Notice>
      ) : (
        <ol className="activity-list">
          {list.items.map((a) => (
            <li key={a.id} data-id={a.id}>
              <Card className="activity">
                <RouteSketch
                  points={a.route_points}
                  color={color}
                  size={96}
                  label={`Route of your ${(ACTIVITY_LABEL[a.activity_type] || 'activity').toLowerCase()} on ${formatDateTime(a.created_at)}`}
                />
                <div className="activity__body">
                  <div className="activity__head">
                    <Badge tone="info">{ACTIVITY_LABEL[a.activity_type] || a.activity_type}</Badge>
                    <VerificationBadge status={a.verification_status} flags={a.flags} />
                    <time className="muted small" dateTime={a.created_at}>
                      {formatDateTime(a.created_at)}
                    </time>
                  </div>
                  <dl className="activity__stats">
                    <div>
                      <dt>Distance</dt>
                      <dd>{formatKm(a.distance_meters)}</dd>
                    </div>
                    <div>
                      <dt>Time</dt>
                      <dd>{a.duration_seconds ? formatDuration(a.duration_seconds) : '—'}</dd>
                    </div>
                    <div>
                      <dt>Pace</dt>
                      <dd>{formatPace(a.pace_seconds_per_km)}</dd>
                    </div>
                    <div>
                      <dt>Avg speed</dt>
                      <dd>{a.avg_speed_kmh ? `${a.avg_speed_kmh} km/h` : '—'}</dd>
                    </div>
                  </dl>
                </div>
              </Card>
            </li>
          ))}
        </ol>
      )}

      {list.items.length > 0 && (
        <div className="cta-row">
          {list.loading ? (
            <Spinner label="Loading more…" />
          ) : list.error ? (
            <Button variant="secondary" onClick={list.retry}>
              Couldn’t load more — try again
            </Button>
          ) : list.hasMore ? (
            <Button variant="secondary" onClick={list.loadMore}>
              Load more
            </Button>
          ) : (
            <span className="muted small">That’s all your activities.</span>
          )}
        </div>
      )}
    </>
  );
}

const VERIFICATION: Record<string, { label: string; tone: 'success' | 'warning' | 'info' | 'neutral' }> = {
  verified: { label: 'Verified', tone: 'success' },
  unverified: { label: 'Unverified', tone: 'info' },
  flagged: { label: 'Under review', tone: 'warning' },
  rejected: { label: 'Rejected', tone: 'neutral' },
};

/** Server verification result; the reasons are shown as text, never colour alone. */
function VerificationBadge({ status, flags }: { status: Activity['verification_status']; flags: Activity['flags'] }) {
  if (!status) return null;
  const v = VERIFICATION[status];
  const why = (flags || []).map((f) => f.detail).join(' ');
  return (
    <span className="verification" title={why || undefined}>
      <Badge tone={v.tone}>{v.label}</Badge>
      {why && <span className="sc-visually-hidden"> {why}</span>}
    </span>
  );
}
