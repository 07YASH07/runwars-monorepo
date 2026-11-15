/**
 * Player reports (Phase 7).
 *
 * - POST /api/reports      report a post, comment or player profile
 * - GET  /api/me/reports   the caller's own reports and their status
 *
 * The reporter is taken from the session token. A copy of the reported content
 * is stored with the report so the evidence survives if the author deletes it.
 * Limits: no reporting your own content, one open report per item, 20 per hour.
 */
import type express from 'express';
import type { Pool } from 'pg';
import { TARGET_ID_PATTERN, isTargetType, loadTarget } from '../moderation/content';
import type { ModerationSchema } from '../moderation/schema';
import { MODERATION_PENDING } from '../moderation/schema';
import { CURSOR_SQL, nextCursor, parseCursor, parseLimit } from './pagination';

export const REPORT_REASONS = ['spam', 'harassment', 'hate', 'sexual', 'violence', 'cheating', 'impersonation', 'privacy', 'other'] as const;
const MAX_REPORTS_PER_HOUR = 20;

export function registerReportRoutes(app: express.Express, deps: { pool: Pool; requireAuth: express.RequestHandler; schema: ModerationSchema }) {
  const { pool, requireAuth, schema } = deps;

  app.post('/api/reports', requireAuth, async (req, res) => {
    if (!(await schema.isReady())) return res.status(503).json(MODERATION_PENDING);
    const { targetType, reason } = req.body || {};
    const targetId = String(req.body?.targetId ?? '');
    const details = typeof req.body?.details === 'string' ? req.body.details.trim() : '';
    if (!isTargetType(targetType) || !TARGET_ID_PATTERN[targetType].test(targetId)) return res.status(400).json({ error: 'Choose a post, comment or player to report.' });
    if (!(REPORT_REASONS as readonly string[]).includes(reason)) return res.status(400).json({ error: 'Choose a reason.' });
    if (details.length > 1000) return res.status(400).json({ error: 'Details must be 1000 characters or fewer.' });
    if (reason === 'other' && details.length < 5) return res.status(400).json({ error: 'Please describe the problem.' });
    try {
      const target = await loadTarget(pool, targetType, targetId);
      if (!target.exists) return res.status(404).json({ error: 'That content no longer exists.' });
      if (target.ownerId === req.userId) return res.status(400).json({ error: 'You can’t report your own content.', code: 'OWN_CONTENT' });
      const recent = await pool.query(`SELECT COUNT(*)::int AS n FROM reports WHERE reporter_id = $1 AND created_at > NOW() - interval '1 hour'`, [req.userId]);
      if (recent.rows[0].n >= MAX_REPORTS_PER_HOUR) return res.status(429).json({ error: 'You have sent a lot of reports. Please try again later.' });
      const r = await pool.query(
        `INSERT INTO reports (reporter_id, target_type, target_id, target_owner_id, reason, details, content_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (reporter_id, target_type, target_id) WHERE status = 'open' DO NOTHING
         RETURNING id, status, created_at`,
        [req.userId, targetType, targetId, target.ownerId, reason, details || null, JSON.stringify(target.view)]
      );
      if (!r.rowCount) return res.status(409).json({ error: 'You have already reported this. Our team will review it.', code: 'ALREADY_REPORTED' });
      res.status(201).json(r.rows[0]);
    } catch (err: any) {
      if (err?.code === '42P01') {
        schema.markMissing();
        return res.status(503).json(MODERATION_PENDING);
      }
      console.error('[Reports] create error:', err.message);
      res.status(500).json({ error: 'Could not send your report.' });
    }
  });

  app.get('/api/me/reports', requireAuth, async (req, res) => {
    if (!(await schema.isReady())) return res.json({ available: false, items: [], nextCursor: null });
    const limit = parseLimit(req.query.limit, 50, 20);
    const cursor = parseCursor(req.query.before, /^\d{1,18}$/);
    if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
    try {
      const params: unknown[] = [req.userId, limit + 1];
      let where = 'reporter_id = $1';
      if (cursor) where += ` AND (created_at, id) < ($${params.push(cursor.at)}::timestamptz, $${params.push(cursor.id)}::bigint)`;
      // Reporters see the outcome, never who handled it or the moderator's notes.
      const { rows } = await pool.query(
        `SELECT id, target_type, target_id, reason, status, created_at, resolved_at,
                LEFT(COALESCE(content_snapshot ->> 'content', content_snapshot ->> 'display_name', ''), 140) AS excerpt,
                to_char(created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
           FROM reports WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $2`,
        params
      );
      res.json({ available: true, items: rows.slice(0, limit).map(({ cursor_at: _c, ...r }) => r), nextCursor: nextCursor(rows, limit) });
    } catch (err: any) {
      console.error('[Reports] list error:', err.message);
      res.status(500).json({ error: 'Could not load your reports.' });
    }
  });
}
