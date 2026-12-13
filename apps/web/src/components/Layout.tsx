import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Container, buttonClass } from '@strideclash/ui';
import { useAuth } from '../portal/auth';

const NAV = [
  { to: '/features', label: 'Features' },
  { to: '/how-it-works', label: 'How it works' },
  { to: '/leaderboard', label: 'Leaderboard' },
  { to: '/community', label: 'Community' },
  { to: '/news', label: 'News' },
];

const FOOTER = [
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
  { to: '/delete-account', label: 'Delete your account' },
];

export function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const { status, logout } = useAuth();

  // Close the mobile menu and start each page at the top.
  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="site">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <Container className="site-header__inner">
          <Link to="/" className="brand" aria-label="StrideClash home">
            <img src="/logo.png" alt="" width={36} height={36} />
            <span>
              STRIDE<span className="brand__accent">CLASH</span>
            </span>
          </Link>
          <button
            type="button"
            className="menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="site-nav"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span className="sc-visually-hidden">{menuOpen ? 'Close menu' : 'Open menu'}</span>
            <span aria-hidden="true">{menuOpen ? '✕' : '☰'}</span>
          </button>
          <nav id="site-nav" className={menuOpen ? 'site-nav site-nav--open' : 'site-nav'} aria-label="Main">
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} className="site-nav__link">
                {item.label}
              </NavLink>
            ))}
            {status === 'signed-in' ? (
              <>
                <NavLink to="/app" className="site-nav__link">
                  My portal
                </NavLink>
                <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => logout()}>
                  Log out
                </button>
              </>
            ) : (
              <NavLink to="/login" className="site-nav__link">
                Log in
              </NavLink>
            )}
            <Link to="/download" className={buttonClass('primary', 'sm')}>
              Get the app
            </Link>
          </nav>
        </Container>
      </header>

      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>

      <footer className="site-footer">
        <Container className="site-footer__inner">
          <div>
            <div className="brand brand--footer">
              <span>
                STRIDE<span className="brand__accent">CLASH</span>
              </span>
            </div>
            <p className="muted">Run, walk or ride to claim your streets.</p>
          </div>
          <nav aria-label="Footer">
            <ul className="footer-links">
              {FOOTER.map((item) => (
                <li key={item.to}>
                  <Link to={item.to}>{item.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        </Container>
        <Container>
          <p className="muted small">© {new Date().getFullYear()} StrideClash. Beta software.</p>
        </Container>
      </footer>
    </div>
  );
}

/** Sets the browser tab title for a page. */
export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · StrideClash` : 'StrideClash — Run your city';
  }, [title]);
}
