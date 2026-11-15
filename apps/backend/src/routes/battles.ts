/**
 * Player battle history and disputes (Phase 6).
 *
 * - GET  /api/me/battles            the caller's battles (attacker or defender)
 * - POST /api/battles/:id/dispute   the LOSER of a battle may dispute it once,
 *                                   within 7 days; admins then uphold/overturn
 *
 * Identity comes from the session token only. Before migrate-v8 is applied the
 * list is empty with available=false and disputes return 503.
 */
import type express from 'express';
import type { Pool } from 'pg';
import type { GameplaySchema } from '../gameplay/schema';
import { CURSOR_SQL, nextCursor, parseCursor, parseLimit } from './pagination';

export const DISPUTE_WINDOW_DAYS = 7;

export function registerBattleRoutes(app: express.Express, deps: { pool: Pool; requireAuth: express.RequestHandler; schema: GameplaySchema }) {
  const { pool, requireAuth, schema } = deps;

  app.get('/api/me/battles', requireAuth, async (req, res) => {
    if (!(await schema.isReady())) return res.json({ available: false, items: [], nextCursor: null });
    const limit = parseLimit(req.query.limit, 50, 10);
    const cursor = parseCursor(req.query.before, /^\d{1,18}$/);
    if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
    try {
      const params: unknown[] = [req.userId, limit + 1, DISPUTE_WINDOW_DAYS];
      let where = '(b.attacker_id = $1 OR b.defender_id = $1)';
      if (cursor) where += ` AND (b.created_at, b.id) < ($${params.push(cursor.at)}::timestamptz, $${params.push(cursor.id)}::bigint)`;
      const { rows } = await pool.query(
        `SELECT b.id, b.created_at, b.outcome, b.rule, b.dispute_status, b.disputed_at, b.resolved_at, b.resolution_note,
                (b.attacker_id = $1) AS i_attacked,
                (b.winner_id = $1) AS i_won,
                CASE WHEN b.attacker_id = $1 THEN b.defender_id ELSE b.attacker_id END AS opponent_id,
                o.display_name AS opponent_name,
                CASE WHEN b.attacker_id = $1 THEN b.attacker_value ELSE b.defender_value END AS my_value,
                CASE WHEN b.attacker_id = $1 THEN b.defender_value ELSE b.attacker_value END AS their_value,
                (CASE WHEN b.attacker_id = $1 THEN b.attacker_zone ELSE b.defender_zone END ->> 'areaSquareMeters')::float AS my_zone_area,
                (b.loser_id = $1 AND b.dispute_status = 'none' AND b.created_at > NOW() - ($3 || ' days')::interval) AS can_dispute,
                to_char(b.created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
           FROM battles b
           LEFT JOIN users o ON o.id = CASE WHEN b.attacker_id = $1 THEN b.defender_id ELSE b.attacker_id END
          WHERE ${where}
          ORDER BY b.created_at DESC, b.id DESC
          LIMIT $2`,
        params
      );
      res.json({ available: true, items: rows.slice(0, limit).map(({ cursor_at: _c, ...b }) => b), nextCursor: nextCursor(rows, limit) });
    } catch (err: any) {
      if (err?.code === '42P01' || err?.code === '42703') schema.markMissing();
      console.error('[Battles] list error:', err.message);
      res.status(500).json({ error: 'Could not load your battles.' });
    }
  });

  app.post('/api/battles/:id/dispute', requireAuth, async (req, res) => {
    if (!(await schema.isReady())) return res.status(503).json({ error: 'Battle disputes are not available yet.', code: 'GAMEPLAY_MIGRATION_PENDING' });
    if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Battle not found.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 10 || reason.length > 1000) return res.status(400).json({ error: 'Explain what went wrong in 10–1000 characters.' });
    try {
      const r = await pool.query(
        `UPDATE battles SET dispute_status = 'open', dispute_reason = $3, disputed_at = NOW()
          WHERE id = $1 AND loser_id = $2 AND dispute_status = 'none'
            AND created_at > NOW() - ($4 || ' days')::interval
          RETURNING id, dispute_status, disputed_at`,
        [req.params.id, req.userId, reason, DISPUTE_WINDOW_DAYS]
      );
      if (r.rowCount) return res.json(r.rows[0]);
      // Explain why without revealing other players' battles.
      const b = await pool.query('SELECT loser_id, winner_id, dispute_status, created_at FROM battles WHERE id = $1', [req.params.id]);
      const row = b.rows[0];
      if (!row || (row.loser_id !== req.userId && row.winner_id !== req.userId)) return res.status(404).json({ error: 'Battle not found.' });
      if (row.loser_id !== req.userId) return res.status(403).json({ error: 'Only the player who lost a battle can dispute it.', code: 'NOT_LOSER' });
      if (row.dispute_status !== 'none') return res.status(409).json({ error: 'This battle has already been disputed.', code: 'ALREADY_DISPUTED' });
      return res.status(409).json({ error: `Battles can only be disputed within ${DISPUTE_WINDOW_DAYS} days.`, code: 'DISPUTE_WINDOW_CLOSED' });
    } catch (err: any) {
      console.error('[Battles] dispute error:', err.message);
      res.status(500).json({ error: 'Could not open the dispute.' });
    }
  });
}
