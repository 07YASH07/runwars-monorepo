/**
 * Ranking queries for a time window (week, month, season). Only competitive
 * (verified) activities count, and only active (not suspended/banned) players
 * are ranked. Public profile fields only.
 */
import type { Pool } from 'pg';
import { activePlayer, competitiveRun } from './policy';

export const RANK_METRICS = ['xp', 'distance', 'activities', 'zones'] as const;
export type RankMetric = (typeof RANK_METRICS)[number];

export interface Window {
  from: string; // ISO, inclusive
  to: string; // ISO, exclusive
}

export function currentWeek(now = new Date()): Window {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  const from = new Date(d.getTime() - dow * 86400000);
  return { from: from.toISOString(), to: new Date(from.getTime() + 7 * 86400000).toISOString() };
}

export function currentMonth(now = new Date()): Window {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { from: from.toISOString(), to: to.toISOString() };
}

/** Per-player totals in the window ($1 = from, $2 = to); one row per player with anything counted. */
export function windowTotalsSql(): string {
  return `
    WITH runs_w AS (
      SELECT r.user_id, COUNT(*) AS activities, SUM(r.distance_meters) AS distance
        FROM runs r WHERE r.created_at >= $1 AND r.created_at < $2 AND ${competitiveRun('r')}
       GROUP BY r.user_id),
    zones_w AS (
      SELECT t.owner_id AS user_id, COUNT(*) AS zones
        FROM territories t JOIN runs r ON r.id = (to_jsonb(t) ->> 'run_id')::int
       WHERE t.claimed_at >= $1 AND t.claimed_at < $2 AND ${competitiveRun('r')}
       GROUP BY t.owner_id),
    xp_w AS (
      SELECT user_id, SUM(amount) AS xp FROM xp_events WHERE created_at >= $1 AND created_at < $2 GROUP BY user_id),
    ids AS (SELECT user_id FROM runs_w UNION SELECT user_id FROM zones_w UNION SELECT user_id FROM xp_w),
    totals AS (
      SELECT ids.user_id,
             COALESCE(xp_w.xp, 0)::int AS xp,
             COALESCE(runs_w.distance, 0)::float AS distance,
             COALESCE(runs_w.activities, 0)::int AS activities,
             COALESCE(zones_w.zones, 0)::int AS zones
        FROM ids LEFT JOIN runs_w USING (user_id) LEFT JOIN zones_w USING (user_id) LEFT JOIN xp_w USING (user_id)
        JOIN users u ON u.id = ids.user_id
       WHERE ${activePlayer('u')})`;
}

/**
 * One page of the ranking plus the caller's own position (if they are ranked).
 * `metric` comes from the RANK_METRICS whitelist, never from raw input.
 */
export async function rankWindow(pool: Pool, w: Window, metric: RankMetric, limit: number, offset: number, meId?: string | null) {
  const { rows } = await pool.query(
    `${windowTotalsSql()},
     ranked AS (
       SELECT t.*, RANK() OVER (ORDER BY t.${metric} DESC) AS rank,
              ROW_NUMBER() OVER (ORDER BY t.${metric} DESC, t.user_id) AS pos,
              COUNT(*) OVER () AS total
         FROM totals t WHERE t.${metric} > 0)
     SELECT ranked.rank::int, ranked.total::int, ranked.user_id AS id, u.display_name, u.character_type, u.color,
            ranked.xp, ranked.distance, ranked.activities, ranked.zones, ranked.${metric} AS value,
            (ranked.pos > $4 AND ranked.pos <= $4 + $3) AS in_page,
            (ranked.user_id = $5) AS is_me
       FROM ranked JOIN users u ON u.id = ranked.user_id
      WHERE (ranked.pos > $4 AND ranked.pos <= $4 + $3) OR ranked.user_id = $5
      ORDER BY ranked.pos`,
    [w.from, w.to, limit, offset, meId ?? null]
  );
  const me = rows.find((r) => r.is_me);
  return {
    total: rows[0]?.total ?? 0,
    items: rows.filter((r) => r.in_page).map(({ total: _t, in_page: _p, is_me: _m, ...r }) => r),
    me: me ? { rank: me.rank as number, value: me.value as number } : null,
  };
}
