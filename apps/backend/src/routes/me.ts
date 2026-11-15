/**
 * Player-portal endpoints for the signed-in user's own data.
 *
 * Every route requires a valid session and only ever reads rows belonging to
 * req.userId (from the verified token) — there is no user id parameter, so one
 * player can never request another player's history, routes or zones.
 * Lists use keyset pagination on (timestamp, id) so pages stay stable while
 * new activities are recorded.
 */
import type { Express, RequestHandler } from 'express';
import type { Pool } from 'pg';

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;

function parseLimit(raw: unknown): number {
  const n = parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

/**
 * Cursor = "<UTC timestamp with microseconds>|<id>", taken from a previous
 * response's nextCursor. Postgres formats the timestamp (JS Date keeps only
 * milliseconds, which would make keyset comparisons skip rows).
 */
const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const CURSOR_SQL = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;

function parseCursor(raw: unknown, idPattern: RegExp): { at: string; id: string } | null | 'invalid' {
  if (raw === undefined || raw === '') return null;
  const s = String(raw);
  const i = s.lastIndexOf('|');
  if (i <= 0) return 'invalid';
  const at = s.slice(0, i);
  const id = s.slice(i + 1);
  if (!CURSOR_TS.test(at) || !idPattern.test(id)) return 'invalid';
  return { at, id };
}

function nextCursor(rows: Array<{ cursor_at: string; id: string | number }>, limit: number): string | null {
  if (rows.length <= limit) return null;
  const last = rows[limit - 1];
  return `${last.cursor_at}|${last.id}`;
}

const ACTIVITIES = ['all', 'run', 'walk', 'cycle'];
const METRICS = ['territory', 'zones', 'distance'];

export function registerMeRoutes(
  app: Express,
  deps: {
    pool: Pool;
    requireAuth: RequestHandler;
    runSummaryRow: (row: any) => Record<string, unknown>;
  }
) {
  const { pool, requireAuth, runSummaryRow } = deps;

  // Own activity history, newest first. Includes route points: they belong to the caller.
  app.get('/api/me/runs', requireAuth, async (req, res) => {
    const limit = parseLimit(req.query.limit);
    const cursor = parseCursor(req.query.before, /^\d{1,12}$/);
    if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
    try {
      const params: unknown[] = [req.userId, limit + 1];
      let where = 'user_id = $1';
      if (cursor) {
        params.push(cursor.at, cursor.id);
        where += ' AND (created_at, id) < ($3::timestamptz, $4::int)';
      }
      const { rows } = await pool.query(
        `SELECT id, distance_meters, activity_type, created_at, route_points,
                to_char(created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
           FROM runs WHERE ${where}
          ORDER BY created_at DESC, id DESC
          LIMIT $2`,
        params
      );
      res.json({
        items: rows.slice(0, limit).map((r) => ({
          ...runSummaryRow(r),
          route_points: Array.isArray(r.route_points) ? r.route_points : [],
        })),
        nextCursor: nextCursor(rows, limit),
      });
    } catch (err: any) {
      console.error('[Me] runs error:', err.message);
      res.status(500).json({ error: 'Could not load your activities.' });
    }
  });

  // Own zones currently held, newest first.
  app.get('/api/me/territories', requireAuth, async (req, res) => {
    const limit = parseLimit(req.query.limit);
    const cursor = parseCursor(req.query.before, /^[\w-]{1,64}$/);
    if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
    try {
      const params: unknown[] = [req.userId, limit + 1];
      let where = 'owner_id = $1';
      if (cursor) {
        params.push(cursor.at, cursor.id);
        where += ' AND (claimed_at, id) < ($3::timestamptz, $4::text)';
      }
      const [{ rows }, totals] = await Promise.all([
        pool.query(
          `SELECT id, polygon_coordinates, area_square_meters, color, activity_type, claimed_at,
                  to_char(claimed_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
             FROM territories WHERE ${where}
            ORDER BY claimed_at DESC, id DESC
            LIMIT $2`,
          params
        ),
        pool.query(
          `SELECT COUNT(*)::int AS zones, COALESCE(SUM(area_square_meters), 0)::float AS area
             FROM territories WHERE owner_id = $1`,
          [req.userId]
        ),
      ]);
      res.json({
        items: rows.slice(0, limit).map((t) => ({
          id: t.id,
          area_square_meters: t.area_square_meters || 0,
          color: t.color,
          activity_type: t.activity_type || 'run',
          claimed_at: t.claimed_at,
          polygon: Array.isArray(t.polygon_coordinates) ? t.polygon_coordinates : [],
        })),
        totals: { zones: totals.rows[0].zones, area_square_meters: totals.rows[0].area },
        nextCursor: nextCursor(rows, limit),
      });
    } catch (err: any) {
      console.error('[Me] territories error:', err.message);
      res.status(500).json({ error: 'Could not load your zones.' });
    }
  });

  // Own position on the global leaderboard, using the same totals as GET /leaderboard.
  app.get('/api/me/rank', requireAuth, async (req, res) => {
    const activity = ACTIVITIES.includes(String(req.query.activity)) ? String(req.query.activity) : 'all';
    const metric = METRICS.includes(String(req.query.metric)) ? String(req.query.metric) : 'territory';
    // Column name comes from a fixed whitelist, never from user input.
    const column = metric === 'distance' ? 'total_distance' : metric === 'zones' ? 'total_zones' : 'total_territory';
    try {
      const { rows } = await pool.query(
        `WITH agg AS (
           SELECT u.id,
                  COALESCE(t.area, 0)::float AS total_territory,
                  COALESCE(t.zones, 0)::int AS total_zones,
                  COALESCE(r.dist, 0)::float AS total_distance
             FROM users u
             LEFT JOIN (SELECT owner_id, SUM(area_square_meters) AS area, COUNT(*) AS zones
                          FROM territories WHERE ($2 = 'all' OR activity_type = $2) GROUP BY owner_id) t
                    ON t.owner_id = u.id
             LEFT JOIN (SELECT user_id, SUM(distance_meters) AS dist
                          FROM runs WHERE ($2 = 'all' OR activity_type = $2) GROUP BY user_id) r
                    ON r.user_id = u.id
         ),
         ranked AS (
           SELECT id, RANK() OVER (ORDER BY ${column} DESC) AS position
             FROM agg WHERE ${column} > 0
         )
         SELECT (SELECT COUNT(*) FROM ranked)::int AS ranked_players,
                (SELECT position FROM ranked WHERE id = $1)::int AS position,
                (SELECT ${column} FROM agg WHERE id = $1)::float AS value`,
        [req.userId, activity]
      );
      const r = rows[0];
      res.json({
        metric,
        activity,
        value: r.value ?? 0,
        position: r.position ?? null, // null = not ranked yet (nothing recorded for this metric)
        rankedPlayers: r.ranked_players,
      });
    } catch (err: any) {
      console.error('[Me] rank error:', err.message);
      res.status(500).json({ error: 'Could not load your ranking.' });
    }
  });
}
