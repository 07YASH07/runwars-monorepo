import { lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { LayoutDashboard, LineChart, Users as UsersIcon, Send, ShieldAlert, LogOut, ScrollText, Footprints, Map as MapIcon, Swords, Flag, Trophy, Megaphone } from 'lucide-react';
import { Badge, Notice } from '@strideclash/ui';
import { AdminAuthProvider, useAdminAuth } from './context/AdminAuthContext';
import AuthModal from './components/AuthModal';
import Dashboard from './pages/Dashboard';
import Analytics from './pages/Analytics';
import Users from './pages/Users';
import AuditLog from './pages/AuditLog';
import PushBroadcaster from './pages/PushBroadcaster';
import ActivityReview from './pages/ActivityReview';
// The map library is only downloaded by admins who open Zones.
const Zones = lazy(() => import('./pages/Zones'));
import Battles from './pages/Battles';
import Moderation from './pages/Moderation';
import Seasons from './pages/Seasons';
import Campaigns from './pages/Campaigns';

/**
 * Navigation is filtered by the signed-in admin's permissions for clarity only.
 * Every API call is authorised again on the server against the role stored in
 * the database, so hiding a link is never the security boundary.
 */
const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.read', end: true },
  { to: '/analytics', label: 'Analytics', icon: LineChart, permission: 'analytics.read' },
  { to: '/users', label: 'Users', icon: UsersIcon, permission: 'users.read' },
  { to: '/moderation', label: 'Moderation', icon: Flag, permission: 'content.moderate' },
  { to: '/activities', label: 'Activity review', icon: Footprints, permission: 'runs.review' },
  { to: '/zones', label: 'Zones', icon: MapIcon, permission: 'territories.manage' },
  { to: '/battles', label: 'Battles', icon: Swords, permission: 'battles.read' },
  { to: '/seasons', label: 'Seasons', icon: Trophy, permission: 'seasons.manage' },
  { to: '/campaigns', label: 'Campaigns', icon: Megaphone, permission: 'push.send' },
  { to: '/push', label: 'Push & announcements', icon: Send, permission: ['push.send', 'announcements.manage'] },
  { to: '/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.read' },
];

function allowed(can: (p: string) => boolean, permission: string | string[]) {
  return Array.isArray(permission) ? permission.some(can) : can(permission);
}

const Sidebar = () => {
  const { logout, admin, can, session } = useAdminAuth();
  return (
    <div className="sidebar">
      <div className="sidebar__brand">
        <ShieldAlert color="var(--sc-secondary)" aria-hidden="true" />
        <span>
          StrideClash <span className="sidebar__accent">Admin</span>
        </span>
      </div>
      <nav className="sidebar__nav" aria-label="Admin">
        {NAV.filter((n) => allowed(can, n.permission)).map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className="sidebar__link">
            <Icon size={18} aria-hidden="true" /> {label}
          </NavLink>
        ))}
      </nav>
      <div className="sidebar__me">
        <div className="sidebar__name">{admin?.displayName}</div>
        <Badge tone="info">{admin?.roleLabel}</Badge>
        {session && (
          <div className="muted small" style={{ marginTop: 6 }}>
            Session renews automatically until you sign out or close this tab.
          </div>
        )}
        <button className="btn btn-secondary sidebar__logout" onClick={logout}>
          <LogOut size={16} aria-hidden="true" /> Sign out
        </button>
      </div>
    </div>
  );
};

function Guard({ permission, children }: { permission: string | string[]; children: ReactNode }) {
  const { can } = useAdminAuth();
  if (!allowed(can, permission)) {
    return (
      <Notice tone="warning" title="Not available for your role">
        Ask a Super Admin if you need access to this page.
      </Notice>
    );
  }
  return <>{children}</>;
}

const AdminLayout = () => {
  const { token } = useAdminAuth();
  if (!token) return <AuthModal />;

  return (
    <div className="app-layout">
      <Sidebar />
      <main className="main-content">
        <Routes>
          <Route path="/" element={<Guard permission="dashboard.read"><Dashboard /></Guard>} />
          <Route path="/analytics" element={<Guard permission="analytics.read"><Analytics /></Guard>} />
          <Route path="/users" element={<Guard permission="users.read"><Users /></Guard>} />
          <Route path="/push" element={<Guard permission={['push.send', 'announcements.manage']}><PushBroadcaster /></Guard>} />
          <Route path="/audit" element={<Guard permission="audit.read"><AuditLog /></Guard>} />
          <Route path="/activities" element={<Guard permission="runs.review"><ActivityReview /></Guard>} />
          <Route path="/zones" element={<Guard permission="territories.manage"><Suspense fallback={<p className="muted">Loading map…</p>}><Zones /></Suspense></Guard>} />
          <Route path="/battles" element={<Guard permission="battles.read"><Battles /></Guard>} />
          <Route path="/moderation" element={<Guard permission="content.moderate"><Moderation /></Guard>} />
          <Route path="/seasons" element={<Guard permission="seasons.manage"><Seasons /></Guard>} />
          <Route path="/campaigns" element={<Guard permission="push.send"><Campaigns /></Guard>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
};

export default function App() {
  return (
    <AdminAuthProvider>
      <Router basename="/admin">
        <AdminLayout />
      </Router>
    </AdminAuthProvider>
  );
}
