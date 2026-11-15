/**
 * Progression API for players and the public website (Phase 8).
 *
 * Public:  GET /api/rankings, GET /api/seasons, GET /api/seasons/:id/standings
 * Player:  GET /api/me/progress, GET /api/me/achievements,
 *          GET /api/me/notifications, GET /api/me/notifications/unread-count,
 *          POST /api/me/notifications/read
 * Before migrate-v10 the public endpoints answer available=false and the
 * player endpoints return empty results, so nothing breaks.
 */
import type express from 'express';
import type { Pool } from 'pg';
import type { Progression } from '../progression/engine';
import { COUNTING_POLICY_TEXT, levelFor, xpForLevel } from '../progression/policy';
import { RANK_METRICS, currentMonth, currentWeek, rankWindow } from '../progression/rankings';
import type { RankMetric, Window } from '../progression/rankings';
import { CURSOR_SQL, nextCursor, parseCursor, parseLimit } from './pagination';

export function seasonState(s: { starts_at: Date; ends_at: Date; finalized_at: Date | null }, now = Date.now()) {
  if (s.finalized_at) return 'finalized';
  if (now < new Date(s.starts_at).getTime()) return 'upcoming';
  if (now < new Date(s.ends_at).getTime()) return 'active';
  return 'ended';
}

export function registerProgressionRoutes(
  app: express.Express,
  deps: { pool: Pool; progression: Progression; requireAuth: express.RequestHandler; optionalAuth: express.RequestHandler }
) {
  const { pool, progression, requireAuth, optionalAuth } = deps;
  const pending = { available: false, policy: COUNTING_POLICY_TEXT };

  async function currentSeason() {
    const r = await pool.query(`SELECT * FROM seasons WHERE starts_at <= NOW() AND ends_at > NOW() ORDER BY starts_at DESC LIMIT 1`);
    return r.rows[0] || null;
  }

  async function resolveWindow(period: string, seasonId: unknown): Promise<{ window: Window; season?: any } | { error: string; status: number }> {
    if (period === 'week') return { window: currentWeek() };
    if (period === 'month') return { window: currentMonth() };
    if (period === 'season') {
      const s = seasonId !== undefined && seasonId !== ''
        ? /^\d{1,9}$/.test(String(seasonId)) ? (await pool.query('SELECT * FROM seasons WHERE id = $1', [seasonId])).rows[0] : undefined
        : await currentSeason();
      if (!s) return { error: seasonId ? 'Season not found.' : 'There is no active season right now.', status: 404 };
      return { window: { from: new Date(s.starts_at).toISOString(), to: new Date(s.ends_at).toISOString() }, season: s };
    }
    return { error: 'period must be week, month or season.', status: 400 };
  }

  // ── Public rankings ────────────────────────────────────────────────────────

  app.get('/api/rankings', optionalAuth, async (req, res) => {
    try {
      if (!(await progression.isReady())) return res.json({ ...pending, items: [] });
      const period = String(req.query.period || 'week');
      const metric = (RANK_METRICS as readonly string[]).includes(String(req.query.metric)) ? (String(req.query.metric) as RankMetric) : 'xp';
      const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 20, 1), 50);
      const offset = Math.min(Math.max(parseInt(String(req.query.offset), 10) || 0, 0), 10_000);
      const w = await resolveWindow(period, req.query.season);
      if ('error' in w) return res.status(w.status).json({ error: w.error });
      // A finalized season is served from its frozen standings.
      if (w.season?.finalized_at) {
        const order = metric === 'distance' ? 'distance_meters' : metric;
        const { rows } = await pool.query(
          `SELECT RANK() OVER (ORDER BY s.${order} DESC)::int AS rank, COUNT(*) OVER ()::int AS total, s.user_id AS id,
                  u.display_name, u.character_type, u.color, s.xp, s.distance_meters AS distance, s.activities, s.zones, s.${order} AS value
             FROM season_standings s JOIN users u ON u.id = s.user_id
            WHERE s.season_id = $1 AND s.${order} > 0 ORDER BY s.${order} DESC, s.user_id LIMIT $2 OFFSET $3`,
          [w.season.id, limit, offset]
        );
        return res.json({ available: true, policy: COUNTING_POLICY_TEXT, period, metric, window: w.window, season: w.season && { id: w.season.id, name: w.season.name, state: 'finalized' }, total: rows[0]?.total ?? 0, items: rows.map(({ total: _t, ...r }) => r), me: null });
      }
      const r = await rankWindow(pool, w.window, metric, limit, offset, req.userId);
      res.json({
        available: true,
        policy: COUNTING_POLICY_TEXT,
        period,
        metric,
        window: w.window,
        season: w.season ? { id: w.season.id, name: w.season.name, state: seasonState(w.season) } : null,
        ...r,
      });
    } catch (err: any) {
      console.error('[Rankings]', err.message);
      res.status(500).json({ error: 'Could not load rankings.' });
    }
  });

  app.get('/api/seasons', async (_req, res) => {
    try {
      if (!(await progression.isReady())) return res.json({ ...pending, items: [], current: null });
      const { rows } = await pool.query(`SELECT id, name, starts_at, ends_at, finalized_at FROM seasons ORDER BY starts_at DESC LIMIT 50`);
      const items = rows.map((s) => ({ ...s, state: seasonState(s) }));
      res.json({ available: true, items, current: items.find((s) => s.state === 'active') || null });
    } catch (err: any) {
      console.error('[Seasons]', err.message);
      res.status(500).json({ error: 'Could not load seasons.' });
    }
  });

  // ── Player progress ────────────────────────────────────────────────────────

  app.get('/api/me/progress', requireAuth, async (req, res) => {
    try {
      if (!(await progression.isReady())) return res.json(pending);
      const m = await progression.metrics(req.userId!);
      const level = levelFor(m.xp);
      const [recent, week, season] = await Promise.all([
        pool.query(
          `SELECT e.kind, e.amount, e.source_type, e.source_id, e.created_at FROM xp_events e WHERE e.user_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 10`,
          [req.userId]
        ),
        rankWindow(pool, currentWeek(), 'xp', 1, 0, req.userId),
        currentSeason(),
      ]);
      const seasonRank = season ? await rankWindow(pool, { from: new Date(season.starts_at).toISOString(), to: new Date(season.ends_at).toISOString() }, 'xp', 1, 0, req.userId) : null;
      res.json({
        available: true,
        policy: COUNTING_POLICY_TEXT,
        xp: m.xp,
        level,
        levelFloor: xpForLevel(level),
        nextLevelAt: xpForLevel(level + 1),
        streak: { current: m.current_streak, longest: m.streak_days },
        week: { rank: week.me?.rank ?? null, xp: week.me?.value ?? 0, rankedPlayers: week.total },
        season: season ? { id: season.id, name: season.name, endsAt: season.ends_at, rank: seasonRank?.me?.rank ?? null, xp: seasonRank?.me?.value ?? 0 } : null,
        recent: recent.rows,
      });
    } catch (err: any) {
      console.error('[Progress]', err.message);
      res.status(500).json({ error: 'Could not load your progress.' });
    }
  });

  app.get('/api/me/achievements', requireAuth, async (req, res) => {
    try {
      if (!(await progression.isReady())) return res.json({ ...pending, items: [] });
      await progression.refreshAchievements(req.userId!);
      const m = await progression.metrics(req.userId!);
      const { rows } = await pool.query(
        `SELECT a.code, a.title, a.description, a.icon, a.category, a.metric, a.threshold, a.xp_reward, u.unlocked_at
           FROM achievements a LEFT JOIN user_achievements u ON u.code = a.code AND u.user_id = $1
          WHERE a.active ORDER BY a.sort_order`,
        [req.userId]
      );
      res.json({
        available: true,
        items: rows.map((a) => ({ ...a, progress: Math.min(Number(m[a.metric] ?? 0), a.threshold), earned: !!a.unlocked_at })),
      });
    } catch (err: any) {
      console.error('[Achievements]', err.message);
      res.status(500).json({ error: 'Could not load achievements.' });
    }
  });

  // ── Notifications ──────────────────────────────────────────────────────────

  app.get('/api/me/notifications', requireAuth, async (req, res) => {
    try {
      if (!(await progression.isReady())) return res.json({ available: false, items: [], unread: 0, nextCursor: null });
      const limit = parseLimit(req.query.limit, 50, 20);
      const cursor = parseCursor(req.query.before, /^\d{1,18}$/);
      if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
      const params: unknown[] = [req.userId, limit + 1];
      let where = 'user_id = $1';
      if (cursor) where += ` AND (created_at, id) < ($${params.push(cursor.at)}::timestamptz, $${params.push(cursor.id)}::bigint)`;
      const [list, unread] = await Promise.all([
        pool.query(
          `SELECT id, kind, title, body, link, data, read_at, created_at, to_char(created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
             FROM notifications WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $2`,
          params
        ),
        pool.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [req.userId]),
      ]);
      res.json({ available: true, unread: unread.rows[0].n, items: list.rows.slice(0, limit).map(({ cursor_at: _c, ...n }) => n), nextCursor: nextCursor(list.rows, limit) });
    } catch (err: any) {
      console.error('[Notifications]', err.message);
      res.status(500).json({ error: 'Could not load notifications.' });
    }
  });

  app.get('/api/me/notifications/unread-count', requireAuth, async (req, res) => {
    try {
      if (!(await progression.isReady())) return res.json({ available: false, unread: 0 });
      const r = await pool.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [req.userId]);
      res.json({ available: true, unread: r.rows[0].n });
    } catch (err: any) {
      res.status(500).json({ error: 'Could not load notifications.' });
    }
  });

  app.post('/api/me/notifications/read', requireAuth, async (req, res) => {
    try {
      if (!(await progression.isReady())) return res.json({ updated: 0 });
      const all = req.body?.all === true;
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x: unknown) => /^\d{1,18}$/.test(String(x))).slice(0, 200) : [];
      if (!all && !ids.length) return res.status(400).json({ error: 'Pass ids or all=true.' });
      // Only ever the caller's own notifications.
      const r = all
        ? await pool.query(`UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL`, [req.userId])
        : await pool.query(`UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::bigint[])`, [req.userId, ids]);
      res.json({ updated: r.rowCount });
    } catch (err: any) {
      res.status(500).json({ error: 'Could not update notifications.' });
    }
  });
}
