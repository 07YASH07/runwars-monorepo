import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, Notice, Spinner } from '@strideclash/ui';
import { usePageTitle } from '../components/Layout';
import { formatRelative } from '../format';
import { usePortal } from './auth';
import type { AppNotification, NotificationPage } from './portalApi';
import { usePaged } from './usePaged';

/** Only links inside this website are followed. */
const internal = (link: string | null) => (link && link.startsWith('/') && !link.startsWith('//') ? link : null);

export default function Notifications() {
  usePageTitle('Notifications');
  const { api } = usePortal();
  const navigate = useNavigate();
  const list = usePaged<AppNotification, NotificationPage>((cursor, signal) => api.notifications(cursor, 20, signal));
  const [readIds, setReadIds] = useState<Set<number>>(new Set());
  const [allRead, setAllRead] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const available = list.first?.available !== false;
  const isRead = (n: AppNotification) => allRead || !!n.read_at || readIds.has(n.id);
  const unread = list.items.filter((n) => !isRead(n)).length;

  const changed = () => window.dispatchEvent(new Event('notifications:changed'));
  const open = async (n: AppNotification) => {
    if (!isRead(n)) {
      setReadIds((s) => new Set(s).add(n.id));
      api.markRead({ ids: [n.id] }).then(changed, () => {});
    }
    const to = internal(n.link);
    if (to) navigate(to);
  };
  const markAll = async () => {
    setError(null);
    try {
      await api.markRead({ all: true });
      setAllRead(true);
      changed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update notifications.');
    }
  };

  return (
    <>
      <div className="notif-head">
        <h1 className="portal__title">Notifications</h1>
        {available && unread > 0 && <Button variant="secondary" size="sm" onClick={markAll}>Mark all as read</Button>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {!available ? (
        <Notice title="Notifications aren’t switched on yet">They will appear here once the feature is enabled.</Notice>
      ) : list.error && list.items.length === 0 ? (
        <Notice tone="error" title="Could not load notifications" action={<Button variant="secondary" size="sm" onClick={list.retry}>Try again</Button>}>{list.error}</Notice>
      ) : list.loading && list.items.length === 0 ? (
        <Spinner label="Loading notifications…" />
      ) : list.items.length === 0 ? (
        <Notice title="You’re all caught up">Battles, achievements, level-ups and news will show up here.</Notice>
      ) : (
        <ol className="activity-list" data-list="notifications">
          {list.items.map((n) => (
            <li key={n.id} data-notification-id={n.id} data-read={isRead(n)}>
              <Card className={isRead(n) ? 'notif' : 'notif notif--unread'}>
                <button type="button" className="notif__button" onClick={() => open(n)}>
                  <span className="notif__title">
                    {!isRead(n) && <span className="sc-visually-hidden">Unread: </span>}
                    {n.title}
                  </span>
                  <span className="notif__body">{n.body}</span>
                  <span className="muted small">{formatRelative(n.created_at)}</span>
                </button>
              </Card>
            </li>
          ))}
        </ol>
      )}
      {available && list.items.length > 0 && list.hasMore && (
        <div className="cta-row">
          <Button variant="secondary" onClick={list.loadMore} disabled={list.loading}>Load more</Button>
        </div>
      )}
    </>
  );
}
