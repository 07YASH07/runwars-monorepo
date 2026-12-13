/**
 * Admin API: sessions, user management, account status, roles and the audit
 * log. Every route is guarded by requirePermission(); every change is audited
 * in the same transaction as the change itself.
 */
import bcrypt from 'bcryptjs';
import type express from 'express';
import type { Pool } from 'pg';
import { CURSOR_SQL, nextCursor, parseCursor, parseLimit } from '../routes/pagination';
import { isMigrationMissing } from './accountStatus';
import type { AccountStatusCache } from './accountStatus';
import type { AdminGuard } from './adminAuth';
import { ADMIN_MAX_SESSION_SECONDS, endAdminSession, signAdminToken, writeAudit } from './adminAuth';
import {
  ADMIN_ROLES,
  ROLE_LABELS,
  hasPermission,
  isAccountStatus,
  isAdminRole,
  outranks,
  permissionsFor,
} from './permissions';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_ID_RE = /^[\w:.@-]{1,128}$/;
// A real bcrypt hash of a random string: comparing against it keeps the timing
// of "no such user" equal to "wrong password".
const DUMMY_HASH = bcrypt.hashSync('strideclash-timing-equaliser-' + Math.random(), 10);
const GENERIC_LOGIN_ERROR = 'Incorrect email or password, or this account does not have admin access.';

export interface AdminRouteDeps {
  pool: Pool;
  guard: AdminGuard;
  statusCache: AccountStatusCache;
  rateLimited: (key: string, max?: number, windowMs?: number) => boolean;
  /** Called after an account is suspended, banned or deleted (disconnect live sessions). */
  onAccountBlocked: (userId: string) => void;
}

function cleanReason(raw: unknown): string | null {
  const r = typeof raw === 'string' ? raw.trim() : '';
  return r.length >= 3 && r.length <= 500 ? r : null;
}

/** Wraps a handler so a missing v6 migration returns a clear 503 instead of a 500. */
function handle(fn: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err: any) {
      if (isMigrationMissing(err)) {
        return res.status(503).json({ error: 'The admin system is not set up on this server yet.', code: 'ADMIN_MIGRATION_PENDING' });
      }
      console.error('[Admin]', req.method, req.path, err.message);
      if (!res.headersSent) res.status(500).json({ error: 'Admin request failed.' });
    }
  };
}

function adminProfile(row: { id: string; email: string | null; display_name: string | null; admin_role: string }) {
  const role = row.admin_role as (typeof ADMIN_ROLES)[number];
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name || 'Admin',
    role,
    roleLabel: ROLE_LABELS[role],
    permissions: permissionsFor(role),
  };
}

export function registerAdminRoutes(app: express.Express, deps: AdminRouteDeps) {
  const { pool, guard, statusCache, rateLimited, onAccountBlocked } = deps;
  const { requirePermission } = guard;

  // ── Sessions ────────────────────────────────────────────────────────────────

  app.post(
    '/api/admin/session',
    handle(async (req, res) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!EMAIL_RE.test(email) || !password) return res.status(400).json({ error: 'Email and password are required.' });
      if (rateLimited(`admin-login:${email}`, 5) || rateLimited(`admin-login-ip:${req.ip}`, 30)) {
        return res.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
      }
      const r = await pool.query(
        `SELECT id, email, display_name, password_hash, admin_role, status, (to_jsonb(u) ->> 'token_version')::int AS token_version
           FROM users u WHERE lower(email) = $1 LIMIT 1`,
        [email]
      );
      const user = r.rows[0];
      const passwordOk = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
      const isAdmin = !!user && isAdminRole(user.admin_role);
      if (!user || !user.password_hash || !passwordOk || !isAdmin || user.status !== 'active') {
        if (isAdmin) {
          await writeAudit(pool, req, {
            action: passwordOk ? 'admin.login_blocked' : 'admin.login_failed',
            actor: { id: user.id, role: user.admin_role },
            targetType: 'user',
            targetId: user.id,
            details: passwordOk ? { status: user.status } : {},
          });
        }
        return res.status(401).json({ error: GENERIC_LOGIN_ERROR, code: 'ADMIN_LOGIN_FAILED' });
      }
      const authTime = Math.floor(Date.now() / 1000);
      const session = signAdminToken(user.id, authTime, undefined, Number(user.token_version) || 0);
      await writeAudit(pool, req, {
        action: 'admin.login',
        actor: { id: user.id, role: user.admin_role },
        details: { sessionId: session.sessionId },
      });
      res.json({ token: session.token, expiresAt: session.expiresAt, admin: adminProfile(user) });
    })
  );

  app.get(
    '/api/admin/session',
    requirePermission(),
    handle(async (req, res) => {
      const a = req.admin!;
      res.json({
        admin: adminProfile({ id: a.id, email: a.email, display_name: a.displayName, admin_role: a.role }),
        sessionStartedAt: new Date(a.authTime * 1000).toISOString(),
        sessionEndsAt: new Date((a.authTime + ADMIN_MAX_SESSION_SECONDS) * 1000).toISOString(),
      });
    })
  );

  // Extends a valid session by another 30 minutes, up to 8 hours after sign-in.
  app.post(
    '/api/admin/session/refresh',
    requirePermission(),
    handle(async (req, res) => {
      const a = req.admin!;
      const session = signAdminToken(a.id, a.authTime, a.sessionId, a.tokenVersion);
      res.json({ token: session.token, expiresAt: session.expiresAt });
    })
  );

  app.post(
    '/api/admin/session/logout',
    requirePermission(),
    handle(async (req, res) => {
      await writeAudit(pool, req, { action: 'admin.logout', details: { sessionId: req.admin!.sessionId } });
      endAdminSession(req.admin!.sessionId, req.admin!.authTime); // the token stops working now
      res.json({ success: true });
    })
  );

  // ── Users ──────────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/users',
    requirePermission('users.read'),
    handle(async (req, res) => {
      const canSeeEmail = hasPermission(req.admin!.role, 'users.read_private');
      const limit = parseLimit(req.query.limit);
      const cursor = parseCursor(req.query.before, USER_ID_RE);
      if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
      const status = typeof req.query.status === 'string' ? req.query.status : '';
      const role = typeof req.query.role === 'string' ? req.query.role : '';

      const where: string[] = [];
      const params: unknown[] = [];
      const p = (v: unknown) => {
        params.push(v);
        return `$${params.length}`;
      };
      if (q) {
        const like = p('%' + q.replace(/[%_\\]/g, '\\$&') + '%');
        // Email search only for roles that may see emails.
        where.push(canSeeEmail ? `(u.display_name ILIKE ${like} OR u.email ILIKE ${like} OR u.id = ${p(q)})` : `(u.display_name ILIKE ${like} OR u.id = ${p(q)})`);
      }
      if (status) {
        if (!isAccountStatus(status)) return res.status(400).json({ error: 'Invalid status filter.' });
        where.push(`u.status = ${p(status)}`);
      }
      if (role === 'any') where.push('u.admin_role IS NOT NULL');
      else if (role) {
        if (!isAdminRole(role)) return res.status(400).json({ error: 'Invalid role filter.' });
        where.push(`u.admin_role = ${p(role)}`);
      }
      const createdAt = `COALESCE(u.created_at, 'epoch'::timestamptz)`;
      if (cursor) where.push(`(${createdAt}, u.id) < (${p(cursor.at)}::timestamptz, ${p(cursor.id)})`);
      const limitParam = p(limit + 1);

      const { rows } = await pool.query(
        `SELECT u.id, u.email, u.display_name, u.character_type, u.color, u.admin_role, u.status, u.status_reason,
                u.created_at, (u.avatar_url IS NOT NULL AND u.avatar_url <> '') AS has_avatar,
                to_char(${createdAt} AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at,
                (SELECT COUNT(*) FROM runs r WHERE r.user_id = u.id)::int AS total_runs,
                (SELECT COALESCE(SUM(r.distance_meters), 0) FROM runs r WHERE r.user_id = u.id)::float AS total_distance,
                (SELECT COUNT(*) FROM territories t WHERE t.owner_id = u.id)::int AS total_zones
           FROM users u
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY ${createdAt} DESC, u.id DESC
          LIMIT ${limitParam}`,
        params
      );
      res.json({
        items: rows.slice(0, limit).map(({ cursor_at: _c, email, ...u }) => ({ ...u, email: canSeeEmail ? email : undefined })),
        nextCursor: nextCursor(rows, limit),
      });
    })
  );

  app.get(
    '/api/admin/users/:id',
    requirePermission('users.read'),
    handle(async (req, res) => {
      const id = req.params.id;
      if (!USER_ID_RE.test(id)) return res.status(404).json({ error: 'User not found.' });
      const role = req.admin!.role;
      const r = await pool.query(
        `SELECT u.id, u.email, u.display_name, u.character_type, u.color, u.bio, u.coins, u.created_at,
                u.admin_role, u.status, u.status_reason, u.status_changed_at, u.status_changed_by,
                (u.avatar_url IS NOT NULL AND u.avatar_url <> '') AS has_avatar,
                (u.password_hash IS NOT NULL) AS has_password,
                (u.expo_push_token IS NOT NULL AND u.expo_push_token <> '') AS has_push_token,
                (SELECT COUNT(*) FROM runs WHERE user_id = u.id)::int AS total_runs,
                (SELECT COALESCE(SUM(distance_meters), 0) FROM runs WHERE user_id = u.id)::float AS total_distance,
                (SELECT COUNT(*) FROM territories WHERE owner_id = u.id)::int AS total_zones,
                (SELECT COALESCE(SUM(area_square_meters), 0) FROM territories WHERE owner_id = u.id)::float AS total_area,
                (SELECT COUNT(*) FROM posts WHERE user_id = u.id)::int AS total_posts,
                (SELECT COUNT(*) FROM followers WHERE following_id = u.id)::int AS followers,
                (SELECT COUNT(*) FROM followers WHERE follower_id = u.id)::int AS following
           FROM users u WHERE u.id = $1`,
        [id]
      );
      if (!r.rowCount) return res.status(404).json({ error: 'User not found.' });
      const user = r.rows[0];
      if (!hasPermission(role, 'users.read_private')) delete user.email;
      let history: unknown[] | undefined;
      if (hasPermission(role, 'audit.read')) {
        history = (
          await pool.query(
            `SELECT id, actor_id, actor_role, action, reason, details, created_at FROM admin_audit_log
              WHERE target_type = 'user' AND target_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20`,
            [id]
          )
        ).rows;
      }
      res.json({ user, history, canManage: outranks(role, user.admin_role) && id !== req.admin!.id });
    })
  );

  app.post(
    '/api/admin/users/:id/status',
    requirePermission('users.status'),
    handle(async (req, res) => {
      const id = req.params.id;
      const status = req.body?.status;
      const reason = cleanReason(req.body?.reason);
      if (!isAccountStatus(status)) return res.status(400).json({ error: 'Status must be active, suspended or banned.' });
      if (!reason) return res.status(400).json({ error: 'A reason of 3–500 characters is required.' });
      if (id === req.admin!.id) return res.status(403).json({ error: 'You cannot change your own account status.', code: 'SELF_ACTION' });

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await client.query('SELECT id, display_name, admin_role, status FROM users WHERE id = $1 FOR UPDATE', [id]);
        const target = r.rows[0];
        if (!target) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'User not found.' });
        }
        if (!outranks(req.admin!.role, target.admin_role)) {
          await client.query('ROLLBACK');
          return res.status(403).json({ error: 'You cannot change the status of an account with an equal or higher role.', code: 'RANK' });
        }
        if (target.status === status) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: `This account is already ${status}.` });
        }
        await client.query(
          `UPDATE users SET status = $2, status_reason = $3, status_changed_at = NOW(), status_changed_by = $4 WHERE id = $1`,
          [id, status, status === 'active' ? null : reason, req.admin!.id]
        );
        await writeAudit(client, req, {
          action: status === 'active' ? 'user.reactivate' : `user.${status === 'banned' ? 'ban' : 'suspend'}`,
          targetType: 'user',
          targetId: id,
          reason,
          details: { before: target.status, after: status, displayName: target.display_name },
        });
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      statusCache.invalidate(id);
      if (status !== 'active') onAccountBlocked(id);
      res.json({ success: true, status });
    })
  );

  app.post(
    '/api/admin/users/:id/role',
    requirePermission('roles.manage'),
    handle(async (req, res) => {
      const id = req.params.id;
      const role = req.body?.role === null || req.body?.role === '' ? null : req.body?.role;
      const reason = cleanReason(req.body?.reason);
      if (role !== null && !isAdminRole(role)) return res.status(400).json({ error: 'Unknown role.' });
      if (!reason) return res.status(400).json({ error: 'A reason of 3–500 characters is required.' });
      if (id === req.admin!.id) return res.status(403).json({ error: 'You cannot change your own role.', code: 'SELF_ACTION' });

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Lock all Super Admin rows too, so two concurrent demotions cannot remove the last one.
        await client.query(`SELECT id FROM users WHERE admin_role = 'super_admin' FOR UPDATE`);
        const r = await client.query('SELECT id, display_name, admin_role, status, password_hash FROM users WHERE id = $1 FOR UPDATE', [id]);
        const target = r.rows[0];
        if (!target) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'User not found.' });
        }
        if (target.admin_role === role) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'The account already has this role.' });
        }
        if (role !== null && target.status !== 'active') {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Reactivate the account before giving it an admin role.' });
        }
        if (role !== null && !target.password_hash) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Admins sign in with a password. This account only uses Google sign-in.', code: 'NO_PASSWORD' });
        }
        if (target.admin_role === 'super_admin') {
          const others = await client.query(
            `SELECT COUNT(*)::int AS n FROM users WHERE admin_role = 'super_admin' AND status = 'active' AND id <> $1`,
            [id]
          );
          if (others.rows[0].n === 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'There must always be at least one active Super Admin.', code: 'LAST_SUPER_ADMIN' });
          }
        }
        await client.query('UPDATE users SET admin_role = $2 WHERE id = $1', [id, role]);
        await writeAudit(client, req, {
          action: role === null ? 'role.revoke' : 'role.grant',
          targetType: 'user',
          targetId: id,
          reason,
          details: { before: target.admin_role, after: role, displayName: target.display_name },
        });
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      res.json({ success: true, role });
    })
  );

  app.post(
    '/api/admin/user/update',
    requirePermission('users.edit'),
    handle(async (req, res) => {
      const { userId, displayName, characterType, color, bio } = req.body || {};
      const reason = cleanReason(req.body?.reason);
      if (typeof userId !== 'string' || !USER_ID_RE.test(userId)) return res.status(400).json({ error: 'userId is required.' });
      if (!reason) return res.status(400).json({ error: 'A reason of 3–500 characters is required.' });
      if (displayName !== undefined && (typeof displayName !== 'string' || displayName.trim().length < 2 || displayName.trim().length > 40)) {
        return res.status(400).json({ error: 'Display name must be 2–40 characters.' });
      }
      if (bio !== undefined && (typeof bio !== 'string' || bio.trim().length > 160)) return res.status(400).json({ error: 'Bio must be 160 characters or fewer.' });
      if (color !== undefined && !/^#[0-9a-fA-F]{3,8}$/.test(String(color))) return res.status(400).json({ error: 'Invalid colour.' });
      if (characterType !== undefined && !/^[a-z_]{2,20}$/i.test(String(characterType))) return res.status(400).json({ error: 'Invalid class.' });

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await client.query('SELECT id, display_name, character_type, color, bio, admin_role FROM users WHERE id = $1 FOR UPDATE', [userId]);
        const target = r.rows[0];
        if (!target) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'User not found.' });
        }
        if (userId !== req.admin!.id && !outranks(req.admin!.role, target.admin_role)) {
          await client.query('ROLLBACK');
          return res.status(403).json({ error: 'You cannot edit an account with an equal or higher role.', code: 'RANK' });
        }
        const after = {
          display_name: displayName !== undefined ? displayName.trim() : target.display_name,
          character_type: characterType !== undefined ? characterType : target.character_type,
          color: color !== undefined ? color : target.color,
          bio: bio !== undefined ? bio.trim() || null : target.bio,
        };
        await client.query(
          'UPDATE users SET display_name = $2, character_type = $3, color = $4, bio = $5 WHERE id = $1',
          [userId, after.display_name, after.character_type, after.color, after.bio]
        );
        const changed = Object.fromEntries(
          Object.entries(after)
            .filter(([k, v]) => (target as any)[k] !== v)
            .map(([k, v]) => [k, { before: (target as any)[k], after: v }])
        );
        await writeAudit(client, req, { action: 'user.edit', targetType: 'user', targetId: userId, reason, details: { changed } });
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      res.json({ success: true });
    })
  );

  // ── Audit log ──────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/audit',
    requirePermission('audit.read'),
    handle(async (req, res) => {
      const limit = parseLimit(req.query.limit);
      const cursor = parseCursor(req.query.before, /^\d{1,18}$/);
      if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
      const where: string[] = [];
      const params: unknown[] = [];
      const p = (v: unknown) => {
        params.push(v);
        return `$${params.length}`;
      };
      if (typeof req.query.actor === 'string' && req.query.actor) where.push(`a.actor_id = ${p(req.query.actor)}`);
      if (typeof req.query.target === 'string' && req.query.target) where.push(`a.target_id = ${p(req.query.target)}`);
      if (typeof req.query.action === 'string' && /^[a-z_.]{1,64}$/.test(req.query.action)) {
        where.push(`a.action LIKE ${p(req.query.action.replace(/[%_\\]/g, '\\$&') + '%')}`);
      }
      if (cursor) where.push(`(a.created_at, a.id) < (${p(cursor.at)}::timestamptz, ${p(cursor.id)}::bigint)`);
      const limitParam = p(limit + 1);
      const { rows } = await pool.query(
        `SELECT a.id, a.actor_id, actor.display_name AS actor_name, a.actor_role, a.action, a.target_type, a.target_id,
                target.display_name AS target_name, a.reason, a.details, a.ip, a.created_at,
                to_char(a.created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
           FROM admin_audit_log a
           LEFT JOIN users actor ON actor.id = a.actor_id
           LEFT JOIN users target ON a.target_type = 'user' AND target.id = a.target_id
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT ${limitParam}`,
        params
      );
      res.json({ items: rows.slice(0, limit).map(({ cursor_at: _c, ...r }) => r), nextCursor: nextCursor(rows, limit) });
    })
  );
}
