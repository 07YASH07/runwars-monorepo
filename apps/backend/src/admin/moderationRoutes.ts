/**
 * Admin moderation (Phase 7). Permission: content.moderate.
 *
 * - GET  /api/admin/moderation/queue          open reports grouped by item
 * - GET  /api/admin/moderation/item           one item: live content, reported copy,
 *                                             reports, past actions, author summary
 * - POST /api/admin/moderation/actions        remove / profile changes / dismiss
 * - GET  /api/admin/moderation/actions        moderation history (by author or all)
 * - POST /api/admin/moderation/actions/:id/restore   undo an action
 *
 * Every action needs a reason, is rank-checked against the content's author,
 * resolves the item's open reports, and is written to moderation_actions and
 * admin_audit_log in the same transaction.
 */
import type express from 'express';
import type { Pool, PoolClient } from 'pg';
import type { AdminGuard } from './adminAuth';
import { writeAudit } from './adminAuth';
import { outranks } from './permissions';
import { CURSOR_SQL, nextCursor, parseCursor, parseLimit } from '../routes/pagination';
import {
  PROFILE_ACTIONS,
  TARGET_ID_PATTERN,
  changeProfile,
  isTargetType,
  loadTarget,
  removeComment,
  removePost,
  restoreFromSnapshot,
} from '../moderation/content';
import type { ProfileAction, TargetType } from '../moderation/content';
import type { ModerationSchema } from '../moderation/schema';
import { MODERATION_PENDING } from '../moderation/schema';
import type { Progression } from '../progression/engine';

const ACTIONS_BY_TYPE: Record<TargetType, string[]> = {
  post: ['remove', 'dismiss'],
  comment: ['remove', 'dismiss'],
  user: ['clear_bio', 'clear_avatar', 'clear_cover', 'reset_name', 'dismiss'],
};

function cleanReason(raw: unknown): string | null {
  const r = typeof raw === 'string' ? raw.trim() : '';
  return r.length >= 3 && r.length <= 500 ? r : null;
}

/** Report copies can hold inline images; never send those to the browser. */
function slimSnapshot(s: any) {
  if (!s || typeof s !== 'object') return s;
  const { avatar_url: _a, cover_image_url: _c, ...rest } = s;
  return rest;
}

export function registerModerationRoutes(
  app: express.Express,
  deps: { pool: Pool; guard: AdminGuard; schema: ModerationSchema; feedChanged: () => void; progression?: Progression }
) {
  const { pool, guard, schema, feedChanged } = deps;
  const can = guard.requirePermission('content.moderate');

  const handle =
    (fn: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
    async (req, res) => {
      try {
        if (!(await schema.isReady())) return res.status(503).json(MODERATION_PENDING);
        await fn(req, res);
      } catch (err: any) {
        if (err?.code === '42P01') {
          schema.markMissing();
          return res.status(503).json(MODERATION_PENDING);
        }
        console.error('[Moderation]', req.method, req.path, err.message);
        if (!res.headersSent) res.status(500).json({ error: 'Moderation request failed.' });
      }
    };

  async function inTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      c.release();
    }
  }

  // ── Queue ──────────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/moderation/queue',
    can,
    handle(async (req, res) => {
      const type = isTargetType(req.query.type) ? req.query.type : null;
      const limit = parseLimit(req.query.limit, 50, 20);
      const offset = Math.min(Math.max(parseInt(String(req.query.offset), 10) || 0, 0), 10_000);
      const params: unknown[] = [limit, offset];
      const filter = type ? `AND r.target_type = $${params.push(type)}` : '';
      const [items, counts] = await Promise.all([
        pool.query(
          `SELECT r.target_type, r.target_id, MAX(r.target_owner_id) AS owner_id, o.display_name AS owner_name,
                  COUNT(*)::int AS reports, COUNT(DISTINCT r.reporter_id)::int AS reporters,
                  array_agg(DISTINCT r.reason) AS reasons, MIN(r.created_at) AS first_reported_at, MAX(r.created_at) AS last_reported_at,
                  (array_agg(r.content_snapshot ORDER BY r.created_at DESC))[1] AS snapshot,
                  COUNT(*) OVER ()::int AS total
             FROM reports r LEFT JOIN users o ON o.id = r.target_owner_id
            WHERE r.status = 'open' ${filter}
            GROUP BY r.target_type, r.target_id, o.display_name
            ORDER BY COUNT(*) DESC, MIN(r.created_at) ASC
            LIMIT $1 OFFSET $2`,
          params
        ),
        pool.query(`SELECT target_type, COUNT(DISTINCT target_id)::int AS n FROM reports WHERE status = 'open' GROUP BY 1`),
      ]);
      res.json({
        total: items.rows[0]?.total ?? 0,
        counts: Object.fromEntries(counts.rows.map((r) => [r.target_type, r.n])),
        items: items.rows.map(({ total: _t, snapshot, ...i }) => ({ ...i, snapshot: slimSnapshot(snapshot) })),
      });
    })
  );

  // ── One item ───────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/moderation/item',
    can,
    handle(async (req, res) => {
      const type = req.query.type;
      const id = String(req.query.id ?? '');
      if (!isTargetType(type) || !TARGET_ID_PATTERN[type].test(id)) return res.status(400).json({ error: 'Invalid item.' });
      const live = await loadTarget(pool, type, id);
      const [reports, actions] = await Promise.all([
        pool.query(
          `SELECT r.id, r.reporter_id, u.display_name AS reporter_name, r.reason, r.details, r.status, r.created_at, r.resolved_at,
                  r.content_snapshot, r.target_owner_id
             FROM reports r LEFT JOIN users u ON u.id = r.reporter_id
            WHERE r.target_type = $1 AND r.target_id = $2 ORDER BY r.created_at DESC LIMIT 100`,
          [type, id]
        ),
        pool.query(
          `SELECT m.id, m.action, m.actor_id, a.display_name AS actor_name, m.reason, m.restores_action_id, m.created_at,
                  EXISTS (SELECT 1 FROM moderation_actions x WHERE x.restores_action_id = m.id) AS restored
             FROM moderation_actions m LEFT JOIN users a ON a.id = m.actor_id
            WHERE m.target_type = $1 AND m.target_id = $2 ORDER BY m.created_at DESC LIMIT 50`,
          [type, id]
        ),
      ]);
      const ownerId = live.ownerId || reports.rows[0]?.target_owner_id || null;
      let author = null;
      if (ownerId) {
        const a = await pool.query(
          `SELECT u.id, u.display_name, u.admin_role, to_jsonb(u) ->> 'status' AS status,
                  (SELECT COUNT(*) FROM moderation_actions WHERE target_owner_id = u.id AND action NOT IN ('dismiss', 'restore'))::int AS actions_against,
                  (SELECT COUNT(*) FROM reports WHERE target_owner_id = u.id AND status = 'open')::int AS open_reports_against
             FROM users u WHERE u.id = $1`,
          [ownerId]
        );
        author = a.rows[0] || null;
      }
      res.json({
        type,
        id,
        live: live.exists ? slimSnapshot(live.view) : null,
        reports: reports.rows.map(({ content_snapshot, target_owner_id: _o, ...r }) => ({ ...r, snapshot: slimSnapshot(content_snapshot) })),
        actions: actions.rows,
        author: author && { ...author, admin_role: author.admin_role || null },
        allowedActions: ACTIONS_BY_TYPE[type],
        canAct: !author || outranks(req.admin!.role, author.admin_role),
      });
    })
  );

  // ── Take an action ─────────────────────────────────────────────────────────

  app.post(
    '/api/admin/moderation/actions',
    can,
    handle(async (req, res) => {
      const { targetType, action } = req.body || {};
      const targetId = String(req.body?.targetId ?? '');
      const reason = cleanReason(req.body?.reason);
      if (!isTargetType(targetType) || !TARGET_ID_PATTERN[targetType].test(targetId)) return res.status(400).json({ error: 'Invalid item.' });
      if (!ACTIONS_BY_TYPE[targetType].includes(action)) return res.status(400).json({ error: 'That action is not available for this item.' });
      if (!reason) return res.status(400).json({ error: 'A reason of 3–500 characters is required.' });

      const out = await inTx(async (c) => {
        const open = (await c.query(`SELECT id, target_owner_id, reporter_id FROM reports WHERE target_type = $1 AND target_id = $2 AND status = 'open' FOR UPDATE`, [targetType, targetId])).rows;
        let ownerId: string | null = open[0]?.target_owner_id ?? null;
        let stored = '';
        let snapshot: Record<string, unknown> = {};

        if (action === 'dismiss') {
          if (!open.length) return { status: 409, body: { error: 'There are no open reports to dismiss.', code: 'NOTHING_OPEN' } };
          stored = 'dismiss';
        } else {
          const live = await loadTarget(c, targetType, targetId);
          if (!live.exists) return { status: 409, body: { error: 'This content no longer exists. Dismiss the reports or act on the author’s account.', code: 'GONE' } };
          ownerId = live.ownerId;
        }
        const owner = ownerId ? (await c.query('SELECT admin_role FROM users WHERE id = $1', [ownerId])).rows[0] : null;
        if (owner && !outranks(req.admin!.role, owner.admin_role)) {
          return { status: 403, body: { error: 'This content belongs to an account with an equal or higher role than yours.', code: 'RANK' } };
        }

        if (action === 'remove' && targetType === 'post') {
          const r = await removePost(c, targetId);
          stored = 'remove_post';
          snapshot = r!.snapshot;
        } else if (action === 'remove' && targetType === 'comment') {
          const r = await removeComment(c, targetId);
          stored = 'remove_comment';
          snapshot = r!.snapshot;
        } else if (action in PROFILE_ACTIONS) {
          const r = await changeProfile(c, targetId, action as ProfileAction);
          if (!r) return { status: 409, body: { error: 'The account no longer exists.', code: 'GONE' } };
          if ('unchanged' in r) return { status: 409, body: { error: 'Nothing to change: that field is already empty.', code: 'UNCHANGED' } };
          stored = action;
          snapshot = r.snapshot;
        }

        // Resolve this item's open reports (and, for a removed post, reports on its comments).
        const resolvedStatus = stored === 'dismiss' ? 'dismissed' : 'actioned';
        const m = await c.query(
          `INSERT INTO moderation_actions (actor_id, actor_role, action, target_type, target_id, target_owner_id, reason, snapshot, report_ids)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, created_at`,
          [req.admin!.id, req.admin!.role, stored, targetType, targetId, ownerId, reason, JSON.stringify(snapshot), open.map((r) => r.id)]
        );
        const actionId = m.rows[0].id;
        await c.query(
          `UPDATE reports SET status = $1, resolved_by = $2, resolved_at = NOW(), action_id = $3 WHERE target_type = $4 AND target_id = $5 AND status = 'open'`,
          [resolvedStatus, req.admin!.id, actionId, targetType, targetId]
        );
        if (stored === 'remove_post') {
          const commentIds = ((snapshot as any).comments || []).map((cm: any) => String(cm.id));
          if (commentIds.length) {
            await c.query(
              `UPDATE reports SET status = 'actioned', resolved_by = $1, resolved_at = NOW(), action_id = $2
                WHERE target_type = 'comment' AND target_id = ANY($3) AND status = 'open'`,
              [req.admin!.id, actionId, commentIds]
            );
          }
        }
        await writeAudit(c, req, {
          action: `moderation.${stored}`,
          targetType,
          targetId,
          reason,
          details: { owner: ownerId, actionId: Number(actionId), reportsResolved: open.length },
        });
        return { status: 200, body: { success: true, actionId: Number(actionId), action: stored, reportsResolved: open.length }, feed: stored !== 'dismiss' && targetType !== 'user', reporters: open.map((r) => r.reporter_id as string), resolvedStatus };
      });
      if (out.feed) feedChanged();
      if (out.status === 200 && out.reporters?.length) {
        await deps.progression?.onReportsResolved(out.reporters, out.resolvedStatus as 'actioned' | 'dismissed');
      }
      res.status(out.status).json(out.body);
    })
  );

  // ── History ────────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/moderation/actions',
    can,
    handle(async (req, res) => {
      const limit = parseLimit(req.query.limit);
      const cursor = parseCursor(req.query.before, /^\d{1,18}$/);
      if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
      const params: unknown[] = [limit + 1];
      const where: string[] = [];
      if (typeof req.query.owner === 'string' && req.query.owner) where.push(`m.target_owner_id = $${params.push(req.query.owner)}`);
      if (cursor) where.push(`(m.created_at, m.id) < ($${params.push(cursor.at)}::timestamptz, $${params.push(cursor.id)}::bigint)`);
      const { rows } = await pool.query(
        `SELECT m.id, m.action, m.target_type, m.target_id, m.target_owner_id, o.display_name AS owner_name,
                m.actor_id, a.display_name AS actor_name, m.actor_role, m.reason, cardinality(m.report_ids) AS reports,
                m.restores_action_id, m.created_at,
                EXISTS (SELECT 1 FROM moderation_actions x WHERE x.restores_action_id = m.id) AS restored,
                LEFT(COALESCE(m.snapshot -> 'post' ->> 'content', m.snapshot -> 'comment' ->> 'content', m.snapshot ->> 'column', ''), 140) AS excerpt,
                to_char(m.created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
           FROM moderation_actions m
           LEFT JOIN users o ON o.id = m.target_owner_id LEFT JOIN users a ON a.id = m.actor_id
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY m.created_at DESC, m.id DESC LIMIT $1`,
        params
      );
      res.json({ items: rows.slice(0, limit).map(({ cursor_at: _c, ...r }) => r), nextCursor: nextCursor(rows, limit) });
    })
  );

  // ── Restore ────────────────────────────────────────────────────────────────

  app.post(
    '/api/admin/moderation/actions/:id/restore',
    can,
    handle(async (req, res) => {
      if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Action not found.' });
      const reason = cleanReason(req.body?.reason);
      if (!reason) return res.status(400).json({ error: 'A reason of 3–500 characters is required.' });
      const out = await inTx(async (c) => {
        const m = (await c.query(`SELECT * FROM moderation_actions WHERE id = $1`, [req.params.id])).rows[0];
        if (!m) return { status: 404, body: { error: 'Action not found.' } };
        if (m.action === 'dismiss' || m.action === 'restore') return { status: 400, body: { error: 'This action cannot be restored.' } };
        if ((await c.query('SELECT 1 FROM moderation_actions WHERE restores_action_id = $1', [m.id])).rowCount) {
          return { status: 409, body: { error: 'This action was already restored.', code: 'ALREADY_RESTORED' } };
        }
        const owner = m.target_owner_id ? (await c.query('SELECT admin_role FROM users WHERE id = $1', [m.target_owner_id])).rows[0] : null;
        if (owner && !outranks(req.admin!.role, owner.admin_role)) return { status: 403, body: { error: 'You cannot restore content of an equal or higher role.', code: 'RANK' } };
        const problem = await restoreFromSnapshot(c, m.action, m.snapshot);
        if (problem) return { status: 409, body: { error: problem, code: 'CANNOT_RESTORE' } };
        const r = await c.query(
          `INSERT INTO moderation_actions (actor_id, actor_role, action, target_type, target_id, target_owner_id, reason, restores_action_id)
           VALUES ($1, $2, 'restore', $3, $4, $5, $6, $7) RETURNING id`,
          [req.admin!.id, req.admin!.role, m.target_type, m.target_id, m.target_owner_id, reason, m.id]
        );
        await writeAudit(c, req, {
          action: 'moderation.restore',
          targetType: m.target_type,
          targetId: m.target_id,
          reason,
          details: { restoredAction: Number(m.id), originalAction: m.action },
        });
        return { status: 200, body: { success: true, actionId: Number(r.rows[0].id) }, feed: m.target_type !== 'user' };
      });
      if (out.feed) feedChanged();
      res.status(out.status).json(out.body);
    })
  );
}
