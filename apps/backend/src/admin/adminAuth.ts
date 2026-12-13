/**
 * Admin sessions, permission enforcement and the audit trail.
 *
 * - Admins are normal user accounts with users.admin_role set. They sign in
 *   with their own email and password and receive a separate, short-lived
 *   admin token (30 min, renewable for up to 8 h after the password check).
 * - Admin tokens use their own signing key, audience and issuer, so a player
 *   token can never act as an admin token or vice versa.
 * - The token only identifies the person. The role and account status are
 *   re-read from the database on EVERY admin request, so removing a role or
 *   suspending an account takes effect immediately, and nothing the browser
 *   sends can grant a permission.
 * - Every admin action is written to admin_audit_log.
 */
import crypto from 'crypto';
import type express from 'express';
import jwt from 'jsonwebtoken';
import type { Pool, PoolClient } from 'pg';
import { bearer, deriveSigningKey } from '../auth';
import { isMigrationMissing } from './accountStatus';
import type { AdminRole, Permission } from './permissions';
import { hasPermission, isAdminRole } from './permissions';

export const ADMIN_TOKEN_TTL_SECONDS = 30 * 60;
export const ADMIN_MAX_SESSION_SECONDS = 8 * 60 * 60;
const AUDIENCE = 'strideclash-admin';
const ISSUER = 'strideclash';

export interface AdminContext {
  id: string;
  role: AdminRole;
  displayName: string;
  email: string | null;
  authTime: number;
  sessionId: string;
  /** Account session version when the admin signed in (see users.token_version). */
  tokenVersion: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      admin?: AdminContext;
    }
  }
}

function adminSigningKey(): string {
  const env = process.env.ADMIN_JWT_SECRET?.trim();
  if (env && env.length >= 32) return env;
  return deriveSigningKey('strideclash-admin-session-v1');
}

const KEY = adminSigningKey();

export function signAdminToken(userId: string, authTime: number, sessionId: string = crypto.randomUUID(), tokenVersion = 0) {
  const claims: Record<string, unknown> = { sub: userId, typ: 'admin', auth_time: authTime, sid: sessionId };
  if (tokenVersion > 0) claims.tv = tokenVersion;
  const token = jwt.sign(claims, KEY, {
    algorithm: 'HS256',
    expiresIn: ADMIN_TOKEN_TTL_SECONDS,
    audience: AUDIENCE,
    issuer: ISSUER,
  });
  return { token, expiresAt: new Date(Date.now() + ADMIN_TOKEN_TTL_SECONDS * 1000).toISOString(), sessionId };
}

// Sessions ended with "Sign out". A signed-out token must stop working at once, not when
// it expires (up to 30 minutes, renewable to 8 hours). Kept in memory until the session
// could no longer be used anyway; a restart forgets the list (documented limitation).
const endedSessions = new Map<string, number>(); // session id -> unix time it can be forgotten

export function endAdminSession(sessionId: string, authTime: number) {
  const now = Date.now() / 1000;
  for (const [sid, until] of endedSessions) if (until <= now) endedSessions.delete(sid);
  if (endedSessions.size < 100_000) endedSessions.set(sessionId, authTime + ADMIN_MAX_SESSION_SECONDS);
}

type AdminTokenCheck =
  | { ok: true; userId: string; authTime: number; sessionId: string; tokenVersion: number }
  | { ok: false; code: 'ADMIN_SESSION_MISSING' | 'ADMIN_SESSION_EXPIRED' | 'ADMIN_SESSION_INVALID' };

export function verifyAdminToken(token: string | undefined): AdminTokenCheck {
  if (!token) return { ok: false, code: 'ADMIN_SESSION_MISSING' };
  try {
    const p = jwt.verify(token, KEY, { algorithms: ['HS256'], audience: AUDIENCE, issuer: ISSUER }) as jwt.JwtPayload;
    if (p.typ !== 'admin' || typeof p.sub !== 'string' || typeof p.auth_time !== 'number' || typeof p.sid !== 'string') {
      return { ok: false, code: 'ADMIN_SESSION_INVALID' };
    }
    if (Date.now() / 1000 - p.auth_time > ADMIN_MAX_SESSION_SECONDS) return { ok: false, code: 'ADMIN_SESSION_EXPIRED' };
    if (endedSessions.has(p.sid)) return { ok: false, code: 'ADMIN_SESSION_EXPIRED' };
    return { ok: true, userId: p.sub, authTime: p.auth_time, sessionId: p.sid, tokenVersion: Number(p.tv) || 0 };
  } catch (e: any) {
    return { ok: false, code: e?.name === 'TokenExpiredError' ? 'ADMIN_SESSION_EXPIRED' : 'ADMIN_SESSION_INVALID' };
  }
}

// ─── Audit ────────────────────────────────────────────────────────────────────

export interface AuditEntry {
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  reason?: string | null;
  details?: Record<string, unknown>;
  /** Override the actor (e.g. a failed login, where there is no session yet). */
  actor?: { id: string | null; role: string | null };
}

function clientIp(req: express.Request): string {
  return String(req.ip || req.socket?.remoteAddress || '').slice(0, 64);
}

/** Writes one audit row. Pass a transaction client to commit it together with the action. */
export async function writeAudit(db: Pool | PoolClient, req: express.Request, e: AuditEntry): Promise<void> {
  const actorId = e.actor ? e.actor.id : req.admin?.id ?? null;
  const actorRole = e.actor ? e.actor.role : req.admin?.role ?? null;
  await db.query(
    `INSERT INTO admin_audit_log (actor_id, actor_role, action, target_type, target_id, reason, details, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      actorId,
      actorRole,
      e.action,
      e.targetType ?? null,
      e.targetId ?? null,
      e.reason ?? null,
      JSON.stringify(e.details ?? {}),
      clientIp(req),
      String(req.headers['user-agent'] || '').slice(0, 256),
    ]
  );
}

// ─── Permission middleware ────────────────────────────────────────────────────

export function createAdminGuard(pool: Pool) {
  /**
   * Requires a valid admin session whose account (re-read from the database)
   * is active and has a role granting ALL of the listed permissions.
   * With no permissions listed, any active admin passes.
   */
  function requirePermission(...permissions: Permission[]): express.RequestHandler {
    return async (req, res, next) => {
      const check = verifyAdminToken(bearer(req));
      if (!check.ok) {
        const msg = check.code === 'ADMIN_SESSION_EXPIRED' ? 'Admin session expired. Sign in again.' : 'Admin sign-in required.';
        return res.status(401).json({ error: msg, code: check.code });
      }
      let row: any;
      try {
        const r = await pool.query(
          // token_version via to_jsonb: works before and after migrate-v11-security.sql.
          `SELECT id, email, display_name, admin_role, status, (to_jsonb(u) ->> 'token_version')::int AS token_version
             FROM users u WHERE id = $1`,
          [check.userId]
        );
        row = r.rows[0];
      } catch (err: any) {
        if (isMigrationMissing(err)) {
          return res.status(503).json({ error: 'The admin system is not set up on this server yet.', code: 'ADMIN_MIGRATION_PENDING' });
        }
        console.error('[Admin] guard lookup failed:', err.message);
        return res.status(503).json({ error: 'Admin service temporarily unavailable.' });
      }
      if (!row || !isAdminRole(row.admin_role) || row.status !== 'active') {
        return res.status(403).json({ error: 'Your admin access has been removed.', code: 'ADMIN_ACCESS_REVOKED' });
      }
      // "Log out everywhere", a password change or a reset ends admin sessions too.
      if ((Number(row.token_version) || 0) > check.tokenVersion) {
        return res.status(401).json({ error: 'Your session has ended. Sign in again.', code: 'ADMIN_SESSION_REVOKED' });
      }
      const role = row.admin_role as AdminRole;
      req.admin = {
        id: row.id,
        role,
        displayName: row.display_name || 'Admin',
        email: row.email || null,
        authTime: check.authTime,
        sessionId: check.sessionId,
        tokenVersion: check.tokenVersion,
      };
      const missing = permissions.filter((p) => !hasPermission(role, p));
      if (missing.length) {
        // Record denied attempts: they show either a UI bug or someone probing.
        writeAudit(pool, req, {
          action: 'admin.permission_denied',
          targetType: 'endpoint',
          targetId: `${req.method} ${req.baseUrl || ''}${req.path}`.slice(0, 128),
          details: { missing },
        }).catch(() => {});
        return res.status(403).json({ error: 'Your role does not allow this action.', code: 'FORBIDDEN', missing });
      }
      next();
    };
  }

  return { requirePermission };
}

export type AdminGuard = ReturnType<typeof createAdminGuard>;
