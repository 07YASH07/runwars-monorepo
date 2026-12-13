/**
 * Admin API client. Sends the short-lived admin session token as a bearer
 * token. Roles and permissions shown in the UI are only hints for layout: the
 * backend re-checks every request against the role stored in the database.
 */
const fromEnv = (import.meta.env.VITE_BACKEND_URL || '').trim().replace(/\/+$/, '');
export const API_URL = fromEnv && (import.meta.env.DEV || /^https:\/\//i.test(fromEnv)) ? fromEnv : window.location.origin;

export const ADMIN_UNAUTHORIZED_EVENT = 'strideclash-admin:unauthorized';

export class AdminApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = code;
  }
}

export async function adminRequest<T>(
  method: string,
  path: string,
  opts: { token?: string | null; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method,
      signal: opts.signal,
      headers: {
        Accept: 'application/json',
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new AdminApiError('Could not reach the StrideClash server.', 0);
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    // Expired session, or the role/account was revoked since sign-in: end the session.
    if (opts.token && (res.status === 401 || data?.code === 'ADMIN_ACCESS_REVOKED')) {
      // Names the refused token so a late answer for an old session cannot end a newer one.
      window.dispatchEvent(new CustomEvent(ADMIN_UNAUTHORIZED_EVENT, { detail: { token: opts.token } }));
    }
    throw new AdminApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code);
  }
  return data as T;
}

export type AdminRole = 'super_admin' | 'admin' | 'moderator' | 'support' | 'analyst';

export interface AdminProfile {
  id: string;
  email: string | null;
  displayName: string;
  role: AdminRole;
  roleLabel: string;
  permissions: string[];
}

export const ROLE_OPTIONS: { value: AdminRole; label: string; summary: string }[] = [
  { value: 'super_admin', label: 'Super Admin', summary: 'Everything, including roles, deleting accounts and wiping zones.' },
  { value: 'admin', label: 'Admin', summary: 'Users, status, content, zones, announcements, push, analytics, audit log.' },
  { value: 'moderator', label: 'Moderator', summary: 'Suspend or ban players, moderate content and zones. No emails.' },
  { value: 'support', label: 'Support Agent', summary: 'Look up accounts (including email) and edit profile details.' },
  { value: 'analyst', label: 'Analyst', summary: 'Dashboard and aggregate analytics only.' },
];

export function roleLabel(role: string | null | undefined): string {
  return ROLE_OPTIONS.find((r) => r.value === role)?.label || 'Player';
}
