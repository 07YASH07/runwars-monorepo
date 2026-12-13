/**
 * Account security for players (Phase 9): change password, log out of every
 * device, and permanent self-service account deletion.
 *
 *   POST /api/auth/change-password   { currentPassword, newPassword, client? }
 *   POST /api/auth/logout-all
 *   POST /api/me/delete-account      { confirm: "DELETE", password }       (email accounts)
 *                                    { confirm: "DELETE", idToken }        (Google-only accounts)
 *
 * Every action re-checks the password (or a fresh Google sign-in) and is
 * rate limited per account. Ending other sessions needs
 * migrate-v11-security.sql (users.token_version); before it, a password
 * change still works and says that other devices stay signed in.
 */
import type express from 'express';
import type { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import { signUserToken, WEB_TOKEN_TTL, verifyFirebaseIdToken } from '../auth';
import { isMigrationMissing } from '../admin/accountStatus';
import { purgeUserStorage, recordDeletion, recordStorageOutcome, removeAccountData } from '../account/deletion';
import { serverError } from '../security/http';
import { tooMany } from '../security/rateLimit';

export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 128;
const GOOGLE_REAUTH_MAX_AGE_SEC = 10 * 60;
const MIN = 60_000;

interface Deps {
  pool: Pool;
  requireAuth: express.RequestHandler;
  /** Shared limiter: returns details when the key is over its limit. */
  hit: (key: string, max: number, windowMs: number) => { limited: boolean; retryAfterSec: number };
  storageBucket: string;
  /** Called after the password hash changes (keeps the offline mirror in step). */
  onPasswordChanged: (userId: string, passwordHash: string) => void;
  /** Called after sessions were revoked or the account deleted: drop caches and live connections. */
  onSessionsEnded: (userId: string) => void;
  onAccountDeleted: (userId: string) => void;
}

export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters.`;
  if (pw.length > PASSWORD_MAX) return `Password must be ${PASSWORD_MAX} characters or fewer.`;
  return null;
}

const tokenTtl = (client: unknown) => (client === 'web' ? WEB_TOKEN_TTL : undefined);

export function registerAccountRoutes(app: express.Express, deps: Deps) {
  const { pool, requireAuth } = deps;

  const limited = (res: express.Response, key: string, max: number, windowMs: number) => {
    const r = deps.hit(key, max, windowMs);
    if (r.limited) {
      tooMany(res, r.retryAfterSec, 'Too many attempts. Please wait a few minutes and try again.');
      return true;
    }
    return false;
  };

  const loadAccount = async (userId: string) =>
    (
      await pool.query(
        `SELECT id, email, password_hash,
                to_jsonb(u) ->> 'admin_role' AS admin_role,
                COALESCE((to_jsonb(u) ->> 'token_version')::int, 0) AS token_version
           FROM users u WHERE id = $1`,
        [userId]
      )
    ).rows[0];

  // ── Change password ────────────────────────────────────────────────────────
  app.post('/api/auth/change-password', requireAuth, async (req, res) => {
    const userId = req.userId!;
    const { currentPassword, newPassword, client } = req.body || {};
    if (typeof currentPassword !== 'string' || !currentPassword) {
      return res.status(400).json({ error: 'Enter your current password.', code: 'VALIDATION' });
    }
    const problem = passwordProblem(newPassword);
    if (problem) return res.status(400).json({ error: problem, code: 'VALIDATION' });
    if (newPassword === currentPassword) {
      return res.status(400).json({ error: 'Choose a password different from your current one.', code: 'VALIDATION' });
    }
    if (limited(res, `change-password:${userId}`, 5, 15 * MIN)) return;
    try {
      const user = await loadAccount(userId);
      if (!user) return res.status(401).json({ error: 'This account no longer exists.', code: 'ACCOUNT_DELETED' });
      if (!user.password_hash) {
        return res.status(400).json({ error: 'This account signs in with Google, so it has no password to change.', code: 'NO_PASSWORD' });
      }
      // 403, not 401: a wrong password must not sign the user out of the website.
      if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
        return res.status(403).json({ error: 'Your current password is incorrect.', code: 'WRONG_PASSWORD' });
      }
      const hash = await bcrypt.hash(newPassword, 10);
      let tokenVersion: number | null = null;
      try {
        const r = await pool.query(
          `UPDATE users SET password_hash = $2, token_version = token_version + 1, password_changed_at = NOW()
            WHERE id = $1 RETURNING token_version`,
          [userId, hash]
        );
        tokenVersion = r.rows[0]?.token_version ?? null;
      } catch (err: any) {
        if (!isMigrationMissing(err)) throw err;
        await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, hash]);
      }
      deps.onPasswordChanged(userId, hash);
      deps.onSessionsEnded(userId);
      console.log(`[Account] Password changed [ID: ${userId}]`);
      res.json({
        token: signUserToken(userId, { tokenVersion: tokenVersion ?? 0, ttl: tokenTtl(client) }),
        otherSessionsSignedOut: tokenVersion !== null,
      });
    } catch (err) {
      serverError(res, err, 'change-password');
    }
  });

  // ── Log out everywhere ─────────────────────────────────────────────────────
  app.post('/api/auth/logout-all', requireAuth, async (req, res) => {
    const userId = req.userId!;
    if (limited(res, `logout-all:${userId}`, 10, 15 * MIN)) return;
    try {
      await pool.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [userId]);
    } catch (err: any) {
      if (isMigrationMissing(err)) {
        return res.status(503).json({
          error: 'Signing out other devices is not available on this server yet.',
          code: 'SESSIONS_MIGRATION_PENDING',
        });
      }
      return serverError(res, err, 'logout-all');
    }
    deps.onSessionsEnded(userId);
    console.log(`[Account] All sessions ended [ID: ${userId}]`);
    res.json({ success: true });
  });

  // ── Delete account ─────────────────────────────────────────────────────────
  app.post('/api/me/delete-account', requireAuth, async (req, res) => {
    const userId = req.userId!;
    const { confirm, password, idToken } = req.body || {};
    if (confirm !== 'DELETE') {
      return res.status(400).json({ error: 'Type DELETE to confirm that you want to delete your account.', code: 'CONFIRMATION_REQUIRED' });
    }
    if (limited(res, `delete-account:${userId}`, 5, 15 * MIN)) return;

    let user: any;
    try {
      user = await loadAccount(userId);
    } catch (err) {
      return serverError(res, err, 'delete-account lookup');
    }
    if (!user) return res.status(401).json({ error: 'This account no longer exists.', code: 'ACCOUNT_DELETED' });
    if (user.admin_role) {
      return res.status(409).json({
        error: 'Staff accounts cannot be deleted here. Ask a Super Admin to remove your admin role first.',
        code: 'ADMIN_ACCOUNT',
      });
    }

    // Re-authenticate: the password, or a fresh Google sign-in for Google-only accounts.
    if (user.password_hash) {
      if (typeof password !== 'string' || !password) {
        return res.status(400).json({ error: 'Enter your password to confirm.', code: 'PASSWORD_REQUIRED' });
      }
      if (!(await bcrypt.compare(password, user.password_hash))) {
        return res.status(403).json({ error: 'Your password is incorrect.', code: 'WRONG_PASSWORD' });
      }
    } else {
      if (typeof idToken !== 'string' || !idToken) {
        return res.status(400).json({ error: 'Sign in with Google again to confirm.', code: 'REAUTH_REQUIRED' });
      }
      let decoded: any;
      try {
        decoded = await verifyFirebaseIdToken(idToken);
      } catch {
        return res.status(403).json({ error: 'Google sign-in could not be verified.', code: 'REAUTH_FAILED' });
      }
      const sameAccount =
        decoded.uid === userId ||
        (!!decoded.email && decoded.email_verified === true && !!user.email && String(decoded.email).toLowerCase() === String(user.email).toLowerCase());
      const fresh = typeof decoded.auth_time === 'number' && Date.now() / 1000 - decoded.auth_time <= GOOGLE_REAUTH_MAX_AGE_SEC;
      if (!sameAccount || !fresh) {
        return res.status(403).json({ error: 'Sign in with Google again, with this account, to confirm.', code: 'REAUTH_FAILED' });
      }
    }

    const client = await pool.connect();
    let removed: Record<string, number>;
    let recordId: number | null;
    try {
      await client.query('BEGIN');
      const locked = await client.query(`SELECT id, to_jsonb(u) ->> 'admin_role' AS admin_role FROM users u WHERE id = $1 FOR UPDATE`, [userId]);
      if (!locked.rowCount) {
        await client.query('ROLLBACK');
        return res.status(401).json({ error: 'This account no longer exists.', code: 'ACCOUNT_DELETED' });
      }
      if (locked.rows[0].admin_role) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Staff accounts cannot be deleted here.', code: 'ADMIN_ACCOUNT' });
      }
      removed = await removeAccountData(client, userId);
      recordId = await recordDeletion(client, { userId, method: 'self_service', removed });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      return serverError(res, err, 'delete-account');
    } finally {
      client.release();
    }

    deps.onAccountDeleted(userId);
    const storage = await purgeUserStorage(userId, deps.storageBucket);
    await recordStorageOutcome(pool, recordId, storage);
    console.log(`[Account] Account deleted by its owner [ID: ${userId}] storage=${storage.status}`);
    res.json({ deleted: true, removed, photos: storage.status });
  });
}
