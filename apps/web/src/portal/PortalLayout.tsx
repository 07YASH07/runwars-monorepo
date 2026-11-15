import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Avatar, Container } from '@strideclash/ui';
import { safeImageUrl } from '../api';
import { safeColor } from '../format';
import { RequireAuth, useAuth } from './auth';

const TABS = [
  { to: '/app', label: 'Dashboard', end: true },
  { to: '/app/activities', label: 'Activities' },
  { to: '/app/zones', label: 'Zones' },
  { to: '/app/battles', label: 'Battles' },
  { to: '/app/feed', label: 'Feed' },
  { to: '/app/friends', label: 'Friends' },
  { to: '/app/settings', label: 'Settings' },
];

export function PortalLayout() {
  return (
    <RequireAuth>
      <PortalShell />
    </RequireAuth>
  );
}

function PortalShell() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <div className="portal">
      <div className="portal__bar">
        <Container className="portal__bar-inner">
          <div className="portal__me">
            <Avatar
              name={user.display_name}
              src={safeImageUrl(user.avatar_url)}
              size={40}
              ringColor={safeColor(user.color)}
            />
            <div>
              <div className="portal__name">{user.display_name}</div>
              <div className="muted small">Player portal</div>
            </div>
          </div>
          <NotificationBell />
          <nav className="portal__tabs" aria-label="Player portal">
            {TABS.map((t) => (
              <NavLink key={t.to} to={t.to} end={t.end} className="portal__tab">
                {t.label}
              </NavLink>
            ))}
          </nav>
        </Container>
      </div>
      <Container className="portal__content">
        <Outlet />
      </Container>
    </div>
  );
}

/** Unread notification count; refreshed every minute and whenever the page changes. */
function NotificationBell() {
  const { api } = useAuth();
  const { pathname } = useLocation();
  const [state, setState] = useState<{ available: boolean; unread: number } | null>(null);

  useEffect(() => {
    if (!api) return;
    let stop = false;
    const load = () => api.unreadCount().then((r) => !stop && setState(r), () => {});
    load();
    const t = setInterval(load, 60_000);
    const onRead = () => load();
    window.addEventListener('notifications:changed', onRead);
    return () => {
      stop = true;
      clearInterval(t);
      window.removeEventListener('notifications:changed', onRead);
    };
  }, [api, pathname]);

  if (!state?.available) return null;
  const label = state.unread ? `Notifications, ${state.unread} unread` : 'Notifications';
  return (
    <Link to="/app/notifications" className="bell" aria-label={label} data-unread={state.unread}>
      <span aria-hidden="true">🔔</span>
      {state.unread > 0 && <span className="bell__count" aria-hidden="true">{state.unread > 99 ? '99+' : state.unread}</span>}
    </Link>
  );
}
