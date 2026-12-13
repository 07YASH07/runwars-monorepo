/**
 * Website session handling.
 *
 * The backend issues the same bearer token the Android app uses. On the web it
 * is kept in sessionStorage: it survives a page reload but is cleared when the
 * tab is closed, and is never put in a cookie (so there is no CSRF surface).
 * Any 401 from the API signs the user out.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Spinner } from '@strideclash/ui';
import { UNAUTHORIZED_EVENT } from '../api';
import { authApi, portalApi } from './portalApi';
import type { PortalApi, SessionUser } from './portalApi';

const STORAGE_KEY = 'strideclash.session';
const SIGN_OUT_KEY = 'strideclash.signout';

/**
 * Where to go after an intentional sign-out (and what to say). RequireAuth
 * honours it instead of its usual "log in again" redirect; the destination
 * page clears it. Only these destinations are accepted.
 */
export interface SignOutIntent {
  to: '/login' | '/account-deleted';
  notice?: string;
}

export function readSignOutIntent(): SignOutIntent | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(SIGN_OUT_KEY) || 'null');
    if (!v || (v.to !== '/login' && v.to !== '/account-deleted')) return null;
    return { to: v.to, notice: typeof v.notice === 'string' ? v.notice : undefined };
  } catch {
    return null;
  }
}

export function clearSignOutIntent() {
  try {
    sessionStorage.removeItem(SIGN_OUT_KEY);
  } catch {
    /* storage unavailable */
  }
}

interface StoredSession {
  token: string;
  user: SessionUser;
}

function readStored(): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.token === 'string' && parsed.user?.id ? parsed : null;
  } catch {
    return null;
  }
}

function writeStored(s: StoredSession | null) {
  try {
    if (s) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable (private mode): the session lives in memory only */
  }
}

type Status = 'checking' | 'signed-in' | 'signed-out';

interface AuthValue {
  status: Status;
  user: SessionUser | null;
  token: string | null;
  api: PortalApi | null;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; password: string; displayName: string; characterType: string; color: string }) => Promise<void>;
  /** Signs out of this browser; an intent sends the user somewhere specific afterwards. */
  logout: (intent?: SignOutIntent) => void;
  /** Updates the cached user after a profile edit. */
  patchUser: (patch: Partial<SessionUser>) => void;
  /** Swaps in a new token for the same account (after a password change). */
  replaceToken: (token: string) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<StoredSession | null>(() => readStored());
  const [status, setStatus] = useState<Status>(() => (readStored() ? 'checking' : 'signed-out'));

  const apply = useCallback((s: StoredSession | null) => {
    writeStored(s);
    setSession(s);
    setStatus(s ? 'signed-in' : 'signed-out');
  }, []);

  // Re-validate a stored token once on load (it may have expired or been revoked).
  useEffect(() => {
    const stored = readStored();
    if (!stored) return;
    const controller = new AbortController();
    authApi.me(stored.token, controller.signal).then(
      ({ user }) => apply({ token: stored.token, user }),
      (err) => {
        if (controller.signal.aborted) return;
        // Only discard the session when the server rejected it; keep it on network errors.
        if (err?.status === 401) apply(null);
        else setStatus('signed-in');
      }
    );
    return () => controller.abort();
  }, [apply]);

  useEffect(() => {
    const onUnauthorized = () => apply(null);
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [apply]);

  const value = useMemo<AuthValue>(
    () => ({
      status,
      user: session?.user ?? null,
      token: session?.token ?? null,
      api: session ? portalApi(session.token) : null,
      login: async (email, password) => {
        const r = await authApi.login(email, password);
        apply({ token: r.token, user: r.user });
      },
      register: async (input) => {
        const r = await authApi.register(input);
        apply({ token: r.token, user: r.user });
      },
      logout: (intent) => {
        if (intent) {
          try {
            sessionStorage.setItem(SIGN_OUT_KEY, JSON.stringify(intent));
          } catch {
            /* storage unavailable: the usual redirect applies */
          }
        }
        apply(null);
      },
      patchUser: (patch) => {
        if (session) apply({ token: session.token, user: { ...session.user, ...patch } });
      },
      replaceToken: (token) => {
        if (session) apply({ token, user: session.user });
      },
    }),
    [status, session, apply]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Signed-in API client for pages behind <RequireAuth>. */
export function usePortal() {
  const auth = useAuth();
  if (!auth.api || !auth.user) throw new Error('usePortal used outside a signed-in route');
  return { api: auth.api, user: auth.user, auth };
}

/** Accept only same-site paths for post-login redirects (no open redirects). */
export function safeNext(raw: string | null | undefined): string {
  return raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : '/app';
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'checking') return <Spinner label="Checking your session…" />;
  if (status === 'signed-out') {
    const intent = readSignOutIntent();
    if (intent) return <Navigate to={intent.to} replace />;
    const next = location.pathname + location.search;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}
