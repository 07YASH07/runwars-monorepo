/**
 * Admin session. Each admin signs in with their own StrideClash account; the
 * server returns a 30-minute admin token, renewed automatically while the tab
 * is open (at most 8 hours after sign-in). The token lives in sessionStorage
 * only, so closing the tab ends the session. Any 401 signs the admin out.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ADMIN_UNAUTHORIZED_EVENT, adminRequest } from '../adminApi';
import type { AdminProfile } from '../adminApi';

const KEY = 'strideclash.admin-session';

interface Session {
  token: string;
  expiresAt: string;
  admin: AdminProfile;
}

interface AuthContextType {
  session: Session | null;
  token: string | null;
  admin: AdminProfile | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  can: (permission: string) => boolean;
  /** Authenticated request helper bound to the current session. */
  request: <T>(method: string, path: string, opts?: { body?: unknown; signal?: AbortSignal }) => Promise<T>;
}

const AdminAuthContext = createContext<AuthContextType | undefined>(undefined);

function readSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return s && typeof s.token === 'string' && s.admin?.id && Date.parse(s.expiresAt) > Date.now() ? s : null;
  } catch {
    return null;
  }
}

/** Token currently stored for this tab (ignores expiry), used to drop responses for a session that was replaced. */
function storedToken(): string | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return s && typeof s.token === 'string' ? s.token : null;
  } catch {
    return null;
  }
}

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => readSession());

  const apply = useCallback((s: Session | null) => {
    if (s) sessionStorage.setItem(KEY, JSON.stringify(s));
    else sessionStorage.removeItem(KEY);
    // The old shared-secret panel stored its key here; make sure it is gone.
    localStorage.removeItem('strideclash_admin_token');
    setSession(s);
  }, []);

  // Validate a restored session and pick up role changes made since sign-in.
  useEffect(() => {
    const s = readSession();
    if (!s) return;
    // If someone signs out and another admin signs in before this answers, the answer is
    // about the old session: never let it overwrite (or clear) the new one.
    adminRequest<{ admin: AdminProfile }>('GET', '/api/admin/session', { token: s.token }).then(
      (r) => {
        if (storedToken() === s.token) apply({ ...s, admin: r.admin });
      },
      () => {
        if (storedToken() === s.token) apply(null);
      }
    );
  }, [apply]);

  useEffect(() => {
    const onUnauthorized = (e: Event) => {
      const refused = (e as CustomEvent<{ token?: string }>).detail?.token;
      if (!refused || storedToken() === refused) apply(null);
    };
    window.addEventListener(ADMIN_UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(ADMIN_UNAUTHORIZED_EVENT, onUnauthorized);
  }, [apply]);

  // Renew the 30-minute token shortly before it expires.
  useEffect(() => {
    if (!session) return;
    const ms = Math.max(5_000, Date.parse(session.expiresAt) - Date.now() - 2 * 60_000);
    const t = setTimeout(() => {
      adminRequest<{ token: string; expiresAt: string }>('POST', '/api/admin/session/refresh', { token: session.token }).then(
        (r) => {
          if (storedToken() === session.token) apply({ ...session, token: r.token, expiresAt: r.expiresAt });
        },
        () => {
          if (storedToken() === session.token) apply(null); // past the 8-hour limit or access removed
        }
      );
    }, ms);
    return () => clearTimeout(t);
  }, [session, apply]);

  const value = useMemo<AuthContextType>(
    () => ({
      session,
      token: session?.token ?? null,
      admin: session?.admin ?? null,
      login: async (email, password) => {
        const r = await adminRequest<Session>('POST', '/api/admin/session', { body: { email, password } });
        apply(r);
      },
      logout: () => {
        if (session) adminRequest('POST', '/api/admin/session/logout', { token: session.token }).catch(() => {});
        apply(null);
      },
      can: (permission) => !!session?.admin.permissions.includes(permission),
      request: (method, path, opts = {}) => adminRequest(method, path, { ...opts, token: session?.token }),
    }),
    [session, apply]
  );

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export const useAdminAuth = () => {
  const context = useContext(AdminAuthContext);
  if (context === undefined) {
    throw new Error('useAdminAuth must be used within an AdminAuthProvider');
  }
  return context;
};
