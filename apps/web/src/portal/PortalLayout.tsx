import { NavLink, Outlet } from 'react-router-dom';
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
