import { Link } from 'react-router-dom';
import { Badge, Button, Card, Notice, Spinner } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';
import { formatDateTime } from '../format';
import { usePortal } from './auth';
import type { MyReport, ReportPage } from './portalApi';
import { REPORT_REASONS } from './ReportControl';
import { usePaged } from './usePaged';

const STATUS: Record<MyReport['status'], { label: string; tone: 'info' | 'success' | 'neutral' }> = {
  open: { label: 'Waiting for review', tone: 'info' },
  actioned: { label: 'Action taken', tone: 'success' },
  dismissed: { label: 'No action needed', tone: 'neutral' },
};
const NOUN: Record<MyReport['target_type'], string> = { post: 'Post', comment: 'Comment', user: 'Profile' };

export default function MyReports() {
  usePageTitle('My reports');
  const { api } = usePortal();
  const list = usePaged<MyReport, ReportPage>((cursor, signal) => api.myReports(cursor, 20, signal));
  const available = list.first?.available !== false;

  return (
    <>
      <h1 className="portal__title">My reports</h1>
      <p className="muted measure">
        Reports you have sent and what happened. For privacy we don’t share details of action taken against other players.{' '}
        <Link to="/app/settings">Back to settings</Link>
      </p>
      {!available ? (
        <Notice title="Reporting isn’t switched on yet">Reports will appear here once the feature is enabled.</Notice>
      ) : list.error && list.items.length === 0 ? (
        <Notice tone="error" title="Could not load your reports">{list.error}</Notice>
      ) : list.loading && list.items.length === 0 ? (
        <Spinner label="Loading your reports…" />
      ) : list.items.length === 0 ? (
        <Notice title="No reports">You haven’t reported anything. Use “Report” on a post, comment or profile if something breaks the rules.</Notice>
      ) : (
        <ol className="activity-list">
          {list.items.map((r) => (
            <li key={r.id} data-report-id={r.id}>
              <Card>
                <div className="activity__head">
                  <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                  <span className="muted small">{NOUN[r.target_type]} · {REPORT_REASONS.find((x) => x.value === r.reason)?.label || r.reason}</span>
                </div>
                {r.excerpt && <p className="post__body small">“{r.excerpt}”</p>}
                <p className="muted small">Sent {formatDateTime(r.created_at)}{r.resolved_at ? ` · reviewed ${formatDateTime(r.resolved_at)}` : ''}</p>
              </Card>
            </li>
          ))}
        </ol>
      )}
      {available && list.hasMore && list.items.length > 0 && (
        <div className="cta-row">
          <Button variant="secondary" onClick={list.loadMore} disabled={list.loading}>Load more</Button>
        </div>
      )}
    </>
  );
}
