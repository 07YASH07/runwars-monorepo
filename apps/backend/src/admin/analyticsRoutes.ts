/**
 * Admin analytics (Phase 5). Read-only aggregate queries over real data.
 *
 * - Every endpoint requires an admin permission (overview: dashboard.read,
 *   everything else: analytics.read), enforced server-side by the guard.
 * - Responses contain counts, sums and public profile fields only. No GPS
 *   coordinates, routes or zone outlines are ever returned here; raw location
 *   data stays behind the separate, audited `location.read` heatmap.
 * - Each query is bounded by a date range (default: last 30 days, max 2
 *   years) on created_at / claimed_at columns, indexed by
 *   migrate-v7-analytics-indexes.sql. Results are cached for 60 seconds.
 *
 * Definitions:
 * - Active player: recorded an activity, posted, commented or liked in the
 *   window. DAU / WAU / MAU are the 1 / 7 / 30 days ending on the range's
 *   last day.
 * - Zones: territories currently held. A zone lost in a battle is replaced by
 *   the winner's zone, so "zones claimed" counts zones still on the map.
 * - Test accounts: ids starting with "mock-user-" can be excluded with
 *   exclude_test=1 (default: included, as everywhere else in the product).
 */
import type express from 'express';
import type { Pool } from 'pg';
import { isMigrationMissing } from './accountStatus';
import type { AdminGuard } from './adminAuth';

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 731;
const CACHE_TTL_MS = 60_000;
const ACTIVITIES = ['run', 'walk', 'cycle'] as const;
const INTERVALS = ['day', 'week', 'month'] as const;
type Interval = (typeof INTERVALS)[number];

export interface Range {
  from: string; // YYYY-MM-DD (inclusive)
  to: string; // YYYY-MM-DD (inclusive)
  fromTs: string; // ISO, start of `from` (UTC)
  toTs: string; // ISO, start of the day after `to` (exclusive)
  days: number;
  excludeTest: boolean;
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseDay(raw: unknown): Date | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(raw + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) || isoDay(d) !== raw ? null : d;
}

/** Parses from/to (UTC days, inclusive). Returns an error message when invalid. */
export function parseRange(q: express.Request['query']): Range | string {
  const today = new Date(isoDay(new Date()) + 'T00:00:00Z');
  const to = q.to === undefined ? today : parseDay(q.to);
  if (!to) return 'Invalid "to" date (use YYYY-MM-DD).';
  const from = q.from === undefined ? new Date(to.getTime() - 29 * DAY_MS) : parseDay(q.from);
  if (!from) return 'Invalid "from" date (use YYYY-MM-DD).';
  if (from > to) return '"from" must be on or before "to".';
  const days = Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;
  if (days > MAX_RANGE_DAYS) return `Date range is limited to ${MAX_RANGE_DAYS} days.`;
  return {
    from: isoDay(from),
    to: isoDay(to),
    fromTs: from.toISOString(),
    toTs: new Date(to.getTime() + DAY_MS).toISOString(),
    days,
    excludeTest: q.exclude_test === '1' || q.exclude_test === 'true',
  };
}

/** SQL fragment excluding test accounts for a user-id column (column names are constants, never input). */
function notTest(range: Range, column: string): string {
  return range.excludeTest ? ` AND ${column} NOT LIKE 'mock-user-%'` : '';
}

export function registerAnalyticsRoutes(app: express.Express, deps: { pool: Pool; guard: AdminGuard }) {
  const { pool, guard } = deps;
  const cache = new Map<string, { at: number; body: unknown }>();

  /** Validates the range, serves from cache, maps errors. */
  function endpoint(build: (req: express.Request, range: Range) => Promise<unknown>): express.RequestHandler {
    return async (req, res) => {
      const range = parseRange(req.query);
      if (typeof range === 'string') return res.status(400).json({ error: range });
      const key = req.path + '?' + new URLSearchParams(req.query as Record<string, string>).toString();
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) return res.json(hit.body);
      try {
        const body = await build(req, range);
        if (cache.size > 200) cache.clear();
        cache.set(key, { at: Date.now(), body });
        res.json(body);
      } catch (err: any) {
        if (err?.status === 400) return res.status(400).json({ error: err.message });
        console.error('[Analytics]', req.path, err.message);
        res.status(500).json({ error: 'Could not compute analytics.' });
      }
    };
  }

  const badRequest = (message: string) => Object.assign(new Error(message), { status: 400 });

  // ── Overview ────────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/analytics/overview',
    guard.requirePermission('dashboard.read'),
    endpoint(async (_req, r) => {
      const to = new Date(r.toTs).getTime();
      const prevFrom = new Date(new Date(r.fromTs).getTime() - r.days * DAY_MS).toISOString();
      const dau = new Date(to - DAY_MS).toISOString();
      const wau = new Date(to - 7 * DAY_MS).toISOString();
      const mau = new Date(to - 30 * DAY_MS).toISOString();
      const earliest = [prevFrom, mau].sort()[0];
      const t = (c: string) => notTest(r, c);

      const [active, totals, range, prev, byType, statuses] = await Promise.all([
        pool.query(
          `WITH events AS (
             SELECT user_id, created_at FROM runs     WHERE created_at >= $1 AND created_at < $2${t('user_id')}
             UNION ALL
             SELECT user_id, created_at FROM posts    WHERE created_at >= $1 AND created_at < $2${t('user_id')}
             UNION ALL
             SELECT user_id, created_at FROM comments WHERE created_at >= $1 AND created_at < $2${t('user_id')}
             UNION ALL
             SELECT user_id, created_at FROM likes    WHERE created_at >= $1 AND created_at < $2${t('user_id')}
           )
           SELECT COUNT(DISTINCT user_id) FILTER (WHERE created_at >= $3)::int AS dau,
                  COUNT(DISTINCT user_id) FILTER (WHERE created_at >= $4)::int AS wau,
                  COUNT(DISTINCT user_id) FILTER (WHERE created_at >= $5)::int AS mau,
                  COUNT(DISTINCT user_id) FILTER (WHERE created_at >= $6)::int AS range_active,
                  COUNT(DISTINCT user_id) FILTER (WHERE created_at >= $7 AND created_at < $6)::int AS prev_active
             FROM events`,
          [earliest, r.toTs, dau, wau, mau, r.fromTs, prevFrom]
        ),
        pool.query(
          `SELECT (SELECT COUNT(*) FROM users WHERE TRUE${t('id')})::int AS players,
                  (SELECT COUNT(*) FROM runs WHERE TRUE${t('user_id')})::int AS activities,
                  (SELECT COALESCE(SUM(distance_meters), 0) FROM runs WHERE TRUE${t('user_id')})::float AS distance_meters,
                  (SELECT COUNT(*) FROM territories WHERE TRUE${t('owner_id')})::int AS zones_held,
                  (SELECT COALESCE(SUM(area_square_meters), 0) FROM territories WHERE TRUE${t('owner_id')})::float AS area_held_sqm,
                  (SELECT COUNT(DISTINCT owner_id) FROM territories WHERE TRUE${t('owner_id')})::int AS zone_holders,
                  (SELECT COUNT(*) FROM posts WHERE TRUE${t('user_id')})::int AS posts,
                  (SELECT COUNT(*) FROM comments WHERE TRUE${t('user_id')})::int AS comments,
                  (SELECT COUNT(*) FROM likes WHERE TRUE${t('user_id')})::int AS likes,
                  (SELECT COUNT(*) FROM followers WHERE TRUE${t('follower_id')})::int AS follows`
        ),
        rangeTotals(r.fromTs, r.toTs),
        rangeTotals(prevFrom, r.fromTs),
        pool.query(
          `SELECT a.activity_type,
                  COALESCE(r.activities, 0)::int AS activities,
                  COALESCE(r.distance, 0)::float AS distance_meters,
                  COALESCE(r.players, 0)::int AS players,
                  COALESCE(z.zones, 0)::int AS zones_claimed,
                  COALESCE(z.area, 0)::float AS area_claimed_sqm
             FROM unnest($3::text[]) WITH ORDINALITY AS a(activity_type, ord)
             LEFT JOIN (SELECT COALESCE(activity_type, 'run') AS activity_type, COUNT(*) AS activities,
                               SUM(distance_meters) AS distance, COUNT(DISTINCT user_id) AS players
                          FROM runs WHERE created_at >= $1 AND created_at < $2${t('user_id')} GROUP BY 1) r
                    ON r.activity_type = a.activity_type
             LEFT JOIN (SELECT COALESCE(activity_type, 'run') AS activity_type, COUNT(*) AS zones, SUM(area_square_meters) AS area
                          FROM territories WHERE claimed_at >= $1 AND claimed_at < $2${t('owner_id')} GROUP BY 1) z
                    ON z.activity_type = a.activity_type
            ORDER BY a.ord`,
          [r.fromTs, r.toTs, ACTIVITIES]
        ),
        pool
          .query(`SELECT status, COUNT(*)::int AS n FROM users WHERE TRUE${t('id')} GROUP BY status`)
          .then((x) => Object.fromEntries(x.rows.map((row) => [row.status, row.n])))
          .catch((err) => (isMigrationMissing(err) ? null : Promise.reject(err))),
      ]);

      async function rangeTotals(fromTs: string, toTs: string) {
        const x = await pool.query(
          `SELECT (SELECT COUNT(*) FROM users WHERE created_at >= $1 AND created_at < $2${t('id')})::int AS new_players,
                  (SELECT COUNT(*) FROM runs WHERE created_at >= $1 AND created_at < $2${t('user_id')})::int AS activities,
                  (SELECT COALESCE(SUM(distance_meters), 0) FROM runs WHERE created_at >= $1 AND created_at < $2${t('user_id')})::float AS distance_meters,
                  (SELECT COUNT(*) FROM territories WHERE claimed_at >= $1 AND claimed_at < $2${t('owner_id')})::int AS zones_claimed,
                  (SELECT COALESCE(SUM(area_square_meters), 0) FROM territories WHERE claimed_at >= $1 AND claimed_at < $2${t('owner_id')})::float AS area_claimed_sqm,
                  (SELECT COUNT(*) FROM posts WHERE created_at >= $1 AND created_at < $2${t('user_id')})::int AS posts,
                  (SELECT COUNT(*) FROM comments WHERE created_at >= $1 AND created_at < $2${t('user_id')})::int AS comments,
                  (SELECT COUNT(*) FROM likes WHERE created_at >= $1 AND created_at < $2${t('user_id')})::int AS likes,
                  (SELECT COUNT(*) FROM followers WHERE created_at >= $1 AND created_at < $2${t('follower_id')})::int AS follows`,
          [fromTs, toTs]
        );
        return x.rows[0];
      }

      const a = active.rows[0];
      return {
        range: { from: r.from, to: r.to, days: r.days, excludeTest: r.excludeTest },
        previousRange: { from: prevFrom.slice(0, 10), to: new Date(new Date(r.fromTs).getTime() - DAY_MS).toISOString().slice(0, 10) },
        activePlayers: { dau: a.dau, wau: a.wau, mau: a.mau, inRange: a.range_active, previousRange: a.prev_active },
        totals: totals.rows[0],
        inRange: { ...range, activePlayers: a.range_active },
        previous: { ...prev, activePlayers: a.prev_active },
        byActivityType: byType.rows,
        accountStatus: statuses,
        generatedAt: new Date().toISOString(),
      };
    })
  );

  // ── Time series ─────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/analytics/timeseries',
    guard.requirePermission('analytics.read'),
    endpoint(async (req, r) => {
      const interval = (INTERVALS as readonly string[]).includes(String(req.query.interval)) ? (String(req.query.interval) as Interval) : 'day';
      const t = (c: string) => notTest(r, c);
      // Buckets are UTC calendar days / ISO weeks (Monday) / months covering the range.
      const bucket = (col: string) => `date_trunc('${interval}', ${col} AT TIME ZONE 'UTC')`;
      const { rows } = await pool.query(
        `WITH buckets AS (
           SELECT generate_series(date_trunc('${interval}', $1::timestamptz AT TIME ZONE 'UTC'),
                                  ($2::timestamptz AT TIME ZONE 'UTC') - interval '1 microsecond',
                                  interval '1 ${interval}') AS b
         ),
         players AS (SELECT ${bucket('created_at')} AS b, COUNT(*) AS n FROM users
                      WHERE created_at >= $1 AND created_at < $2${t('id')} GROUP BY 1),
         acts AS (SELECT ${bucket('created_at')} AS b, COUNT(*) AS n, SUM(distance_meters) AS dist,
                         COUNT(*) FILTER (WHERE activity_type = 'run' OR activity_type IS NULL) AS runs,
                         COUNT(*) FILTER (WHERE activity_type = 'walk') AS walks,
                         COUNT(*) FILTER (WHERE activity_type = 'cycle') AS rides
                    FROM runs WHERE created_at >= $1 AND created_at < $2${t('user_id')} GROUP BY 1),
         zones AS (SELECT ${bucket('claimed_at')} AS b, COUNT(*) AS n, SUM(area_square_meters) AS area FROM territories
                    WHERE claimed_at >= $1 AND claimed_at < $2${t('owner_id')} GROUP BY 1),
         social AS (
           SELECT b, COUNT(*) FILTER (WHERE kind = 'p') AS posts, COUNT(*) FILTER (WHERE kind = 'c') AS comments,
                  COUNT(*) FILTER (WHERE kind = 'l') AS likes
             FROM (SELECT ${bucket('created_at')} AS b, 'p' AS kind FROM posts WHERE created_at >= $1 AND created_at < $2${t('user_id')}
                   UNION ALL SELECT ${bucket('created_at')}, 'c' FROM comments WHERE created_at >= $1 AND created_at < $2${t('user_id')}
                   UNION ALL SELECT ${bucket('created_at')}, 'l' FROM likes WHERE created_at >= $1 AND created_at < $2${t('user_id')}) s
            GROUP BY b
         ),
         active AS (
           SELECT b, COUNT(DISTINCT user_id) AS n
             FROM (SELECT ${bucket('created_at')} AS b, user_id FROM runs WHERE created_at >= $1 AND created_at < $2${t('user_id')}
                   UNION ALL SELECT ${bucket('created_at')}, user_id FROM posts WHERE created_at >= $1 AND created_at < $2${t('user_id')}
                   UNION ALL SELECT ${bucket('created_at')}, user_id FROM comments WHERE created_at >= $1 AND created_at < $2${t('user_id')}
                   UNION ALL SELECT ${bucket('created_at')}, user_id FROM likes WHERE created_at >= $1 AND created_at < $2${t('user_id')}) e
            GROUP BY b
         ),
         base AS (SELECT COUNT(*) AS n FROM users WHERE created_at < $1${t('id')})
         SELECT to_char(buckets.b, 'YYYY-MM-DD') AS bucket,
                COALESCE(players.n, 0)::int AS new_players,
                ((SELECT n FROM base) + SUM(COALESCE(players.n, 0)) OVER (ORDER BY buckets.b))::int AS total_players,
                COALESCE(active.n, 0)::int AS active_players,
                COALESCE(acts.n, 0)::int AS activities,
                COALESCE(acts.runs, 0)::int AS runs,
                COALESCE(acts.walks, 0)::int AS walks,
                COALESCE(acts.rides, 0)::int AS rides,
                COALESCE(acts.dist, 0)::float AS distance_meters,
                COALESCE(zones.n, 0)::int AS zones_claimed,
                COALESCE(zones.area, 0)::float AS area_claimed_sqm,
                COALESCE(social.posts, 0)::int AS posts,
                COALESCE(social.comments, 0)::int AS comments,
                COALESCE(social.likes, 0)::int AS likes
           FROM buckets
           LEFT JOIN players ON players.b = buckets.b
           LEFT JOIN active ON active.b = buckets.b
           LEFT JOIN acts ON acts.b = buckets.b
           LEFT JOIN zones ON zones.b = buckets.b
           LEFT JOIN social ON social.b = buckets.b
          ORDER BY buckets.b`,
        [r.fromTs, r.toTs]
      );
      return { range: { from: r.from, to: r.to, excludeTest: r.excludeTest }, interval, points: rows };
    })
  );

  // ── Leaderboard (paginated) ─────────────────────────────────────────────────

  const LEADERBOARD_METRICS: Record<string, { source: 'runs' | 'territories' | 'posts'; expr: string }> = {
    distance: { source: 'runs', expr: 'SUM(distance_meters)' },
    activities: { source: 'runs', expr: 'COUNT(*)' },
    zones: { source: 'territories', expr: 'COUNT(*)' },
    area: { source: 'territories', expr: 'SUM(area_square_meters)' },
    posts: { source: 'posts', expr: "COUNT(*) FILTER (WHERE post_type = 'user')" },
  };

  app.get(
    '/api/admin/analytics/leaderboard',
    guard.requirePermission('analytics.read'),
    endpoint(async (req, r) => {
      const metric = String(req.query.metric || 'distance');
      const spec = LEADERBOARD_METRICS[metric];
      if (!spec) throw badRequest('Unknown metric.');
      const activity = String(req.query.activity || 'all');
      if (activity !== 'all' && !(ACTIVITIES as readonly string[]).includes(activity)) throw badRequest('Unknown activity type.');
      const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 20, 1), 50);
      const offset = Math.min(Math.max(parseInt(String(req.query.offset), 10) || 0, 0), 10_000);

      const userCol = spec.source === 'territories' ? 'owner_id' : 'user_id';
      const timeCol = spec.source === 'territories' ? 'claimed_at' : 'created_at';
      const params: unknown[] = [r.fromTs, r.toTs];
      let filter = `${timeCol} >= $1 AND ${timeCol} < $2${notTest(r, userCol)}`;
      if (activity !== 'all' && spec.source !== 'posts') {
        params.push(activity);
        filter += ` AND COALESCE(activity_type, 'run') = $${params.length}`;
      }
      params.push(limit, offset);
      const { rows } = await pool.query(
        `WITH agg AS (
           SELECT ${userCol} AS user_id, (${spec.expr})::float AS value
             FROM ${spec.source} WHERE ${filter}
            GROUP BY ${userCol}
         ),
         ranked AS (
           SELECT user_id, value, RANK() OVER (ORDER BY value DESC) AS rank, COUNT(*) OVER () AS total
             FROM agg WHERE value > 0
         )
         SELECT ranked.rank::int, ranked.value, ranked.total::int, u.id, u.display_name, u.character_type, u.color, u.created_at
           FROM ranked JOIN users u ON u.id = ranked.user_id
          ORDER BY ranked.rank, u.id
          LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      const total = rows[0]?.total ?? 0;
      return {
        range: { from: r.from, to: r.to, excludeTest: r.excludeTest },
        metric,
        activity,
        total,
        offset,
        limit,
        items: rows.map(({ total: _t, ...x }) => x),
      };
    })
  );

  // ── Engagement ──────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/analytics/engagement',
    guard.requirePermission('analytics.read'),
    endpoint(async (req, r) => {
      const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 10, 1), 50);
      const offset = Math.min(Math.max(parseInt(String(req.query.offset), 10) || 0, 0), 10_000);
      const t = (c: string) => notTest(r, c);
      const [byType, totals, top] = await Promise.all([
        pool.query(
          `SELECT COALESCE(post_type, 'user') AS post_type, COUNT(*)::int AS posts
             FROM posts WHERE created_at >= $1 AND created_at < $2${t('user_id')} GROUP BY 1 ORDER BY 2 DESC`,
          [r.fromTs, r.toTs]
        ),
        pool.query(
          `WITH p AS (SELECT id FROM posts WHERE created_at >= $1 AND created_at < $2${t('user_id')})
           SELECT (SELECT COUNT(*) FROM p)::int AS posts,
                  (SELECT COUNT(*) FROM likes l JOIN p ON p.id = l.post_id)::int AS likes_on_posts,
                  (SELECT COUNT(*) FROM comments c JOIN p ON p.id = c.post_id)::int AS comments_on_posts,
                  (SELECT COUNT(DISTINCT user_id) FROM posts WHERE created_at >= $1 AND created_at < $2${t('user_id')})::int AS posting_players,
                  (SELECT COUNT(*) FROM p WHERE EXISTS (SELECT 1 FROM likes l WHERE l.post_id = p.id)
                                             OR EXISTS (SELECT 1 FROM comments c WHERE c.post_id = p.id))::int AS posts_with_engagement`,
          [r.fromTs, r.toTs]
        ),
        pool.query(
          `WITH p AS (SELECT id, user_id, content, post_type, created_at FROM posts
                       WHERE created_at >= $1 AND created_at < $2${t('user_id')}),
                scored AS (
                  SELECT p.*, (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id)::int AS likes,
                              (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id)::int AS comments
                    FROM p)
           SELECT s.id, s.post_type, LEFT(s.content, 160) AS excerpt, s.created_at, s.likes, s.comments,
                  u.id AS author_id, u.display_name AS author_name, COUNT(*) OVER ()::int AS total
             FROM scored s LEFT JOIN users u ON u.id = s.user_id
            WHERE s.likes + s.comments > 0
            ORDER BY s.likes + s.comments DESC, s.created_at DESC, s.id DESC
            LIMIT $3 OFFSET $4`,
          [r.fromTs, r.toTs, limit, offset]
        ),
      ]);
      const x = totals.rows[0];
      return {
        range: { from: r.from, to: r.to, excludeTest: r.excludeTest },
        totals: {
          ...x,
          likes_per_post: x.posts ? +(x.likes_on_posts / x.posts).toFixed(2) : 0,
          comments_per_post: x.posts ? +(x.comments_on_posts / x.posts).toFixed(2) : 0,
          engagement_rate: x.posts ? +(x.posts_with_engagement / x.posts).toFixed(3) : 0,
        },
        byPostType: byType.rows,
        topPosts: { total: top.rows[0]?.total ?? 0, offset, limit, items: top.rows.map(({ total: _t, ...p }) => p) },
      };
    })
  );
}

