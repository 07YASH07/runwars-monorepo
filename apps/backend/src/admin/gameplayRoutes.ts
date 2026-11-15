/**
 * Admin: activity review, zone management and battles (Phase 6).
 *
 * Permissions: runs.review (activities), territories.manage (zones),
 * battles.read / battles.resolve (battles). Raw GPS routes are shown only to
 * roles with location.read, and each such view is audited. Every change is
 * audited in the same transaction as the change.
 */
import type express from 'express';
import type { Pool, PoolClient } from 'pg';
import type { Territory } from '@runwars/shared';
import { CURSOR_SQL, nextCursor, parseCursor, parseLimit } from '../routes/pagination';
import type { GameplayRecords, ZoneSnapshot } from '../gameplay/records';
import type { Progression } from '../progression/engine';
import type { GameplaySchema } from '../gameplay/schema';
import { boundsOf } from '../gameplay/verification';
import type { AdminGuard } from './adminAuth';
import { writeAudit } from './adminAuth';
import { hasPermission, outranks } from './permissions';

const RUN_STATUSES = ['flagged', 'unverified', 'verified', 'rejected', 'unchecked', 'all'];
const DISPUTE_FILTERS = ['open', 'upheld', 'overturned', 'none', 'any'];
const MAX_VIEWPORT_DEG = 2; // roughly city-sized; the client must zoom in further
const MAX_ZONES = 500;
const MAX_OUTLINE_POINTS = 80;

function cleanReason(raw: unknown): string | null {
  const r = typeof raw === 'string' ? raw.trim() : '';
  return r.length >= 3 && r.length <= 500 ? r : null;
}

/** Outline without timestamps, decimated for drawing. */
function outline(points: any): { latitude: number; longitude: number }[] {
  const pts = Array.isArray(points)
    ? points.filter((p) => p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)).map((p) => ({ latitude: p.latitude, longitude: p.longitude }))
    : [];
  if (pts.length <= MAX_OUTLINE_POINTS) return pts;
  const step = pts.length / MAX_OUTLINE_POINTS;
  return Array.from({ length: MAX_OUTLINE_POINTS }, (_, i) => pts[Math.floor(i * step)]);
}

export interface GameplayAdminDeps {
  pool: Pool;
  guard: AdminGuard;
  schema: GameplaySchema;
  records: GameplayRecords;
  /** Updates the live map after zones are removed or restored. */
  zonesChanged: (removedIds: string[], restored: Territory[]) => void;
  progression?: Progression;
}

export function registerGameplayAdminRoutes(app: express.Express, deps: GameplayAdminDeps) {
  const { pool, guard, schema, records, zonesChanged } = deps;
  const can = guard.requirePermission;

  /** Runs a handler only when migrate-v8 is applied; maps errors. */
  const handle =
    (needsSchema: boolean, fn: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
    async (req, res) => {
      try {
        if (needsSchema && !(await schema.isReady())) {
          return res.status(503).json({ error: 'Activity review and battle history need the v8 database migration.', code: 'GAMEPLAY_MIGRATION_PENDING' });
        }
        await fn(req, res);
      } catch (err: any) {
        if (err?.code === '42703' || err?.code === '42P01') {
          schema.markMissing();
          return res.status(503).json({ error: 'Activity review and battle history need the v8 database migration.', code: 'GAMEPLAY_MIGRATION_PENDING' });
        }
        console.error('[Admin gameplay]', req.method, req.path, err.message);
        if (!res.headersSent) res.status(500).json({ error: 'Admin request failed.' });
      }
    };

  async function inTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // ── Activities ─────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/runs',
    can('runs.review'),
    handle(true, async (req, res) => {
      const status = RUN_STATUSES.includes(String(req.query.status)) ? String(req.query.status) : 'flagged';
      const limit = parseLimit(req.query.limit);
      const cursor = parseCursor(req.query.before, /^\d{1,12}$/);
      if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
      const where: string[] = [];
      const params: unknown[] = [];
      const p = (v: unknown) => (params.push(v), `$${params.length}`);
      if (status === 'unchecked') where.push('r.verification_status IS NULL');
      else if (status !== 'all') where.push(`r.verification_status = ${p(status)}`);
      if (typeof req.query.user === 'string' && req.query.user) where.push(`r.user_id = ${p(req.query.user)}`);
      if (typeof req.query.activity === 'string' && ['run', 'walk', 'cycle'].includes(req.query.activity)) {
        where.push(`COALESCE(r.activity_type, 'run') = ${p(req.query.activity)}`);
      }
      if (cursor) where.push(`(r.created_at, r.id) < (${p(cursor.at)}::timestamptz, ${p(cursor.id)}::int)`);
      const lim = p(limit + 1);
      const [list, counts] = await Promise.all([
        pool.query(
          `SELECT r.id, r.user_id, u.display_name, COALESCE(r.activity_type, 'run') AS activity_type, r.distance_meters,
                  r.created_at, r.verification_status, r.flags, r.duration_s, r.avg_speed_kmh, r.max_speed_kmh,
                  r.reviewed_by, r.reviewed_at, r.review_note,
                  (SELECT COUNT(*) FROM territories t WHERE t.run_id = r.id)::int AS zones,
                  to_char(r.created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
             FROM runs r LEFT JOIN users u ON u.id = r.user_id
            ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT ${lim}`,
          params
        ),
        pool.query(
          `SELECT COALESCE(verification_status, 'unchecked') AS status, COUNT(*)::int AS n FROM runs GROUP BY 1`
        ),
      ]);
      res.json({
        status,
        counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])),
        items: list.rows.slice(0, limit).map(({ cursor_at: _c, ...r }) => r),
        nextCursor: nextCursor(list.rows, limit),
      });
    })
  );

  app.get(
    '/api/admin/runs/:id',
    can('runs.review'),
    handle(true, async (req, res) => {
      if (!/^\d{1,12}$/.test(req.params.id)) return res.status(404).json({ error: 'Activity not found.' });
      const r = await pool.query(
        `SELECT r.id, r.user_id, u.display_name, u.admin_role AS owner_role, COALESCE(r.activity_type, 'run') AS activity_type,
                r.distance_meters, r.created_at, r.verification_status, r.flags, r.duration_s, r.avg_speed_kmh, r.max_speed_kmh,
                r.reviewed_by, rv.display_name AS reviewed_by_name, r.reviewed_at, r.review_note,
                jsonb_array_length(r.route_points) AS point_count, r.route_points
           FROM runs r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN users rv ON rv.id = r.reviewed_by
          WHERE r.id = $1`,
        [req.params.id]
      );
      if (!r.rowCount) return res.status(404).json({ error: 'Activity not found.' });
      const run = r.rows[0];
      const [zones, battles] = await Promise.all([
        pool.query(`SELECT id, area_square_meters, claimed_at FROM territories WHERE run_id = $1`, [run.id]),
        pool.query(`SELECT id, outcome, defender_id, winner_id, created_at FROM battles WHERE attacker_run_id = $1 ORDER BY id`, [run.id]),
      ]);
      const canSeeRoute = hasPermission(req.admin!.role, 'location.read');
      if (canSeeRoute) {
        await writeAudit(pool, req, { action: 'location.run_view', targetType: 'run', targetId: String(run.id), details: { owner: run.user_id } });
      }
      const route = canSeeRoute
        ? (Array.isArray(run.route_points) ? run.route_points : []).map((p: any) => ({ latitude: p.latitude, longitude: p.longitude, timestamp: p.timestamp }))
        : undefined;
      delete run.route_points;
      res.json({
        run,
        route,
        routeHidden: !canSeeRoute,
        zones: zones.rows,
        battles: battles.rows,
        canReview: outranks(req.admin!.role, run.owner_role),
      });
    })
  );

  app.post(
    '/api/admin/runs/:id/review',
    can('runs.review'),
    handle(true, async (req, res) => {
      if (!/^\d{1,12}$/.test(req.params.id)) return res.status(404).json({ error: 'Activity not found.' });
      const decision = req.body?.decision;
      const reason = cleanReason(req.body?.reason);
      const removeZones = req.body?.removeZones === true;
      if (decision !== 'verify' && decision !== 'reject') return res.status(400).json({ error: 'Decision must be verify or reject.' });
      if (!reason) return res.status(400).json({ error: 'A reason of 3–500 characters is required.' });
      if (decision === 'verify' && removeZones) return res.status(400).json({ error: 'Zones can only be removed when rejecting.' });

      const result = await inTx(async (c) => {
        const r = await c.query(
          `SELECT r.id, r.user_id, r.verification_status, u.admin_role FROM runs r LEFT JOIN users u ON u.id = r.user_id WHERE r.id = $1 FOR UPDATE OF r`,
          [req.params.id]
        );
        const run = r.rows[0];
        if (!run) return { status: 404, body: { error: 'Activity not found.' } };
        if (!outranks(req.admin!.role, run.admin_role)) {
          return { status: 403, body: { error: 'You cannot review an activity by an account with an equal or higher role.', code: 'RANK' } };
        }
        const next = decision === 'verify' ? 'verified' : 'rejected';
        await c.query(
          `UPDATE runs SET verification_status = $2, reviewed_by = $3, reviewed_at = NOW(), review_note = $4 WHERE id = $1`,
          [run.id, next, req.admin!.id, reason]
        );
        let removed: { id: string; owner_id: string; area_square_meters: number; activity_type: string }[] = [];
        if (removeZones) {
          removed = (
            await c.query(
              `DELETE FROM territories WHERE run_id = $1 RETURNING id, owner_id, area_square_meters, activity_type`,
              [run.id]
            )
          ).rows;
          for (const z of removed) {
            await records.capture(
              { territoryId: z.id, event: 'removed_by_admin', ownerId: z.owner_id, runId: run.id, actorId: req.admin!.id, area: z.area_square_meters, activityType: z.activity_type },
              c
            );
          }
        }
        await writeAudit(c, req, {
          action: decision === 'verify' ? 'run.verify' : 'run.reject',
          targetType: 'run',
          targetId: String(run.id),
          reason,
          details: { owner: run.user_id, before: run.verification_status, after: next, zonesRemoved: removed.map((z) => z.id) },
        });
        return { status: 200, body: { success: true, status: next, zonesRemoved: removed.map((z) => z.id) }, removed, owner: run.user_id as string, runId: Number(run.id) };
      });
      if (result.removed?.length) zonesChanged(result.removed.map((z) => z.id), []);
      if (result.status === 200 && result.owner) {
        await deps.progression?.onRunReviewed(result.owner, result.runId!, decision, (result.removed || []).map((z) => z.id));
      }
      res.status(result.status).json(result.body);
    })
  );

  // ── Zones ──────────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/territories',
    can('territories.manage'),
    handle(false, async (req, res) => {
      const bboxRaw = typeof req.query.bbox === 'string' ? req.query.bbox : '';
      const owner = typeof req.query.owner === 'string' && req.query.owner ? req.query.owner : null;
      // Bounds come from the stored columns (v8) or, for zones without them, from the outline itself.
      const bounds = `CROSS JOIN LATERAL (
          SELECT COALESCE((to_jsonb(t) ->> 'min_lat')::float8, MIN((pt ->> 'latitude')::float8))  AS min_lat,
                 COALESCE((to_jsonb(t) ->> 'max_lat')::float8, MAX((pt ->> 'latitude')::float8))  AS max_lat,
                 COALESCE((to_jsonb(t) ->> 'min_lng')::float8, MIN((pt ->> 'longitude')::float8)) AS min_lng,
                 COALESCE((to_jsonb(t) ->> 'max_lng')::float8, MAX((pt ->> 'longitude')::float8)) AS max_lng
            FROM jsonb_array_elements(t.polygon_coordinates) pt) b`;
      const cols = `t.id, t.owner_id, u.display_name AS owner_name, t.color, t.area_square_meters, COALESCE(t.activity_type, 'run') AS activity_type,
                    t.claimed_at, (to_jsonb(t) ->> 'run_id')::int AS run_id, t.polygon_coordinates, b.min_lat, b.max_lat, b.min_lng, b.max_lng`;
      const shape = (rows: any[]) => rows.map(({ polygon_coordinates, cursor_at: _c, ...z }) => ({ ...z, outline: outline(polygon_coordinates) }));

      if (bboxRaw) {
        const nums = bboxRaw.split(',').map(Number);
        if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) return res.status(400).json({ error: 'bbox must be west,south,east,north.' });
        const [w, s, e, n] = nums;
        if (w > e || s > n || Math.abs(s) > 90 || Math.abs(n) > 90 || Math.abs(w) > 180 || Math.abs(e) > 180) return res.status(400).json({ error: 'Invalid bbox.' });
        if (e - w > MAX_VIEWPORT_DEG || n - s > MAX_VIEWPORT_DEG) return res.status(400).json({ error: 'Zoom in to load zones.', code: 'VIEWPORT_TOO_LARGE' });
        const params: unknown[] = [w, s, e, n, MAX_ZONES + 1];
        const { rows } = await pool.query(
          `SELECT ${cols} FROM territories t LEFT JOIN users u ON u.id = t.owner_id ${bounds}
            WHERE b.max_lat >= $2 AND b.min_lat <= $4 AND b.max_lng >= $1 AND b.min_lng <= $3
              ${owner ? `AND t.owner_id = $6` : ''}
            ORDER BY t.area_square_meters DESC
            LIMIT $5`,
          owner ? [...params, owner] : params
        );
        return res.json({ mode: 'viewport', truncated: rows.length > MAX_ZONES, items: shape(rows.slice(0, MAX_ZONES)) });
      }

      const limit = parseLimit(req.query.limit);
      const cursor = parseCursor(req.query.before, /^[\w-]{1,64}$/);
      if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
      const params: unknown[] = [limit + 1];
      const where: string[] = [];
      if (owner) where.push(`t.owner_id = $${params.push(owner)}`);
      if (cursor) where.push(`(t.claimed_at, t.id) < ($${params.push(cursor.at)}::timestamptz, $${params.push(cursor.id)}::text)`);
      const { rows } = await pool.query(
        `SELECT ${cols}, to_char(t.claimed_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
           FROM territories t LEFT JOIN users u ON u.id = t.owner_id ${bounds}
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY t.claimed_at DESC, t.id DESC
          LIMIT $1`,
        params
      );
      res.json({ mode: 'list', items: shape(rows.slice(0, limit)), nextCursor: nextCursor(rows, limit) });
    })
  );

  app.get(
    '/api/admin/territories/:id/history',
    can('territories.manage'),
    handle(true, async (req, res) => {
      const id = req.params.id;
      if (!/^[\w-]{1,64}$/.test(id)) return res.status(404).json({ error: 'Zone not found.' });
      const [zone, captures, battles] = await Promise.all([
        pool.query(`SELECT t.id, t.owner_id, u.display_name AS owner_name, t.area_square_meters, t.claimed_at FROM territories t LEFT JOIN users u ON u.id = t.owner_id WHERE t.id = $1`, [id]),
        pool.query(
          `SELECT c.id, c.event, c.owner_id, o.display_name AS owner_name, c.battle_id, c.run_id, c.actor_id, a.display_name AS actor_name,
                  c.area_square_meters, c.created_at
             FROM territory_captures c LEFT JOIN users o ON o.id = c.owner_id LEFT JOIN users a ON a.id = c.actor_id
            WHERE c.territory_id = $1 ORDER BY c.created_at DESC, c.id DESC LIMIT 100`,
          [id]
        ),
        pool.query(
          `SELECT id, outcome, attacker_id, defender_id, winner_id, dispute_status, created_at FROM battles
            WHERE attacker_territory_id = $1 OR defender_territory_id = $1 ORDER BY created_at DESC LIMIT 50`,
          [id]
        ),
      ]);
      res.json({ zone: zone.rows[0] || null, captures: captures.rows, battles: battles.rows });
    })
  );

  // ── Battles ────────────────────────────────────────────────────────────────

  app.get(
    '/api/admin/battles',
    can('battles.read'),
    handle(true, async (req, res) => {
      const dispute = DISPUTE_FILTERS.includes(String(req.query.dispute)) ? String(req.query.dispute) : 'any';
      const limit = parseLimit(req.query.limit);
      const cursor = parseCursor(req.query.before, /^\d{1,18}$/);
      if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
      const where: string[] = [];
      const params: unknown[] = [];
      const p = (v: unknown) => (params.push(v), `$${params.length}`);
      if (dispute !== 'any') where.push(`b.dispute_status = ${p(dispute)}`);
      if (typeof req.query.player === 'string' && req.query.player) {
        const x = p(req.query.player);
        where.push(`(b.attacker_id = ${x} OR b.defender_id = ${x})`);
      }
      if (req.query.outcome === 'attacker_won' || req.query.outcome === 'defender_held') where.push(`b.outcome = ${p(req.query.outcome)}`);
      if (cursor) where.push(`(b.created_at, b.id) < (${p(cursor.at)}::timestamptz, ${p(cursor.id)}::bigint)`);
      const lim = p(limit + 1);
      const [list, counts] = await Promise.all([
        pool.query(
          `SELECT b.id, b.attacker_id, a.display_name AS attacker_name, b.defender_id, d.display_name AS defender_name,
                  b.winner_id, b.outcome, b.rule, b.attacker_value, b.defender_value,
                  (b.attacker_zone ->> 'areaSquareMeters')::float AS attacker_area, (b.defender_zone ->> 'areaSquareMeters')::float AS defender_area,
                  b.dispute_status, b.disputed_at, b.created_at,
                  to_char(b.created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
             FROM battles b LEFT JOIN users a ON a.id = b.attacker_id LEFT JOIN users d ON d.id = b.defender_id
            ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
            ORDER BY b.created_at DESC, b.id DESC
            LIMIT ${lim}`,
          params
        ),
        pool.query(`SELECT dispute_status, COUNT(*)::int AS n FROM battles GROUP BY 1`),
      ]);
      res.json({
        counts: Object.fromEntries(counts.rows.map((r) => [r.dispute_status, r.n])),
        items: list.rows.slice(0, limit).map(({ cursor_at: _c, ...b }) => b),
        nextCursor: nextCursor(list.rows, limit),
      });
    })
  );

  app.get(
    '/api/admin/battles/:id',
    can('battles.read'),
    handle(true, async (req, res) => {
      if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Battle not found.' });
      const r = await pool.query(
        `SELECT b.*, a.display_name AS attacker_name, a.admin_role AS attacker_role, d.display_name AS defender_name, d.admin_role AS defender_role,
                rv.display_name AS resolved_by_name,
                EXISTS (SELECT 1 FROM territories WHERE id = b.attacker_territory_id) AS attacker_zone_exists,
                EXISTS (SELECT 1 FROM territories WHERE id = b.defender_territory_id) AS defender_zone_exists
           FROM battles b LEFT JOIN users a ON a.id = b.attacker_id LEFT JOIN users d ON d.id = b.defender_id
           LEFT JOIN users rv ON rv.id = b.resolved_by
          WHERE b.id = $1`,
        [req.params.id]
      );
      if (!r.rowCount) return res.status(404).json({ error: 'Battle not found.' });
      const b = r.rows[0];
      // Zone outlines only for roles that manage zones; everyone else sees areas.
      const showOutlines = hasPermission(req.admin!.role, 'territories.manage');
      const zone = (z: any) => ({
        id: z.id,
        areaSquareMeters: z.areaSquareMeters,
        color: z.color,
        activityType: z.activityType,
        claimedAt: z.claimedAt,
        ...(showOutlines ? { outline: outline(z.polygon) } : {}),
      });
      const { attacker_zone, defender_zone, attacker_role, defender_role, ...rest } = b;
      res.json({
        battle: { ...rest, attacker_zone: zone(attacker_zone), defender_zone: zone(defender_zone) },
        canResolve:
          hasPermission(req.admin!.role, 'battles.resolve') &&
          b.dispute_status === 'open' &&
          outranks(req.admin!.role, attacker_role) &&
          outranks(req.admin!.role, defender_role),
      });
    })
  );

  app.post(
    '/api/admin/battles/:id/resolve',
    can('battles.resolve'),
    handle(true, async (req, res) => {
      if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Battle not found.' });
      const decision = req.body?.decision;
      const reason = cleanReason(req.body?.reason);
      if (decision !== 'uphold' && decision !== 'overturn') return res.status(400).json({ error: 'Decision must be uphold or overturn.' });
      if (!reason) return res.status(400).json({ error: 'A reason of 3–500 characters is required.' });

      const out = await inTx(async (c) => {
        const r = await c.query(
          `SELECT b.*, a.admin_role AS attacker_role, d.admin_role AS defender_role
             FROM battles b LEFT JOIN users a ON a.id = b.attacker_id LEFT JOIN users d ON d.id = b.defender_id
            WHERE b.id = $1 FOR UPDATE OF b`,
          [req.params.id]
        );
        const b = r.rows[0];
        if (!b) return { status: 404, body: { error: 'Battle not found.' } };
        if (b.dispute_status !== 'open') return { status: 409, body: { error: 'Only open disputes can be resolved.', code: 'NOT_DISPUTED' } };
        if (!outranks(req.admin!.role, b.attacker_role) || !outranks(req.admin!.role, b.defender_role)) {
          return { status: 403, body: { error: 'This battle involves an account with an equal or higher role than yours.', code: 'RANK' } };
        }

        const removedIds: string[] = [];
        const restored: Territory[] = [];
        if (decision === 'overturn') {
          const attackerWon = b.outcome === 'attacker_won';
          const winnerZone: ZoneSnapshot = attackerWon ? b.attacker_zone : b.defender_zone;
          const loserZone: ZoneSnapshot = attackerWon ? b.defender_zone : b.attacker_zone;
          const loserExists = await c.query('SELECT display_name, avatar_url FROM users WHERE id = $1', [loserZone.ownerId]);
          if (!loserExists.rowCount) return { status: 409, body: { error: 'The losing account no longer exists, so its zone cannot be restored.' } };
          // 1. Remove the winner's zone from this battle (only if it is still theirs).
          const del = await c.query(
            `DELETE FROM territories WHERE id = $1 AND owner_id = $2 RETURNING id, owner_id, area_square_meters, activity_type`,
            [winnerZone.id, winnerZone.ownerId]
          );
          for (const z of del.rows) {
            removedIds.push(z.id);
            await records.capture({ territoryId: z.id, event: 'removed_by_admin', ownerId: z.owner_id, battleId: b.id, actorId: req.admin!.id, area: z.area_square_meters, activityType: z.activity_type }, c);
          }
          // 2. Restore the loser's zone from the battle snapshot (unless it still exists).
          const exists = await c.query('SELECT 1 FROM territories WHERE id = $1', [loserZone.id]);
          if (!exists.rowCount && Array.isArray(loserZone.polygon) && loserZone.polygon.length >= 3) {
            const bb = boundsOf(loserZone.polygon);
            await c.query(
              `INSERT INTO territories (id, owner_id, polygon_coordinates, area_square_meters, color, run_session_id, claimed_at,
                                        avg_speed_kmh, activity_type, run_id, min_lat, max_lat, min_lng, max_lng)
               VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, $9, $10, $11, $12, $13)`,
              [loserZone.id, loserZone.ownerId, JSON.stringify(loserZone.polygon), loserZone.areaSquareMeters, loserZone.color,
               `restored_battle_${b.id}`, loserZone.claimedAt, loserZone.activityType || 'run', loserZone.runId ?? null,
               bb.minLat, bb.maxLat, bb.minLng, bb.maxLng]
            );
            await records.capture({ territoryId: loserZone.id, event: 'restored_by_admin', ownerId: loserZone.ownerId, battleId: b.id, actorId: req.admin!.id, area: loserZone.areaSquareMeters, activityType: loserZone.activityType }, c);
            restored.push({
              id: loserZone.id,
              userId: loserZone.ownerId,
              runSessionId: `restored_battle_${b.id}`,
              polygonCoordinates: loserZone.polygon as any,
              areaSquareMeters: loserZone.areaSquareMeters,
              claimedAt: loserZone.claimedAt,
              color: loserZone.color,
              ownerName: loserExists.rows[0].display_name || 'Runner',
              ownerAvatar: loserExists.rows[0].avatar_url || '',
              avgSpeedKmh: 0,
              activityType: (loserZone.activityType as any) || 'run',
            } as Territory);
          }
        }
        await c.query(
          `UPDATE battles SET dispute_status = $2, resolved_by = $3, resolved_at = NOW(), resolution_note = $4 WHERE id = $1`,
          [b.id, decision === 'overturn' ? 'overturned' : 'upheld', req.admin!.id, reason]
        );
        await writeAudit(c, req, {
          action: decision === 'overturn' ? 'battle.overturn' : 'battle.uphold',
          targetType: 'battle',
          targetId: String(b.id),
          reason,
          details: { outcome: b.outcome, winner: b.winner_id, loser: b.loser_id, zonesRemoved: removedIds, zonesRestored: restored.map((t) => t.id) },
        });
        return { status: 200, body: { success: true, dispute_status: decision === 'overturn' ? 'overturned' : 'upheld', zonesRemoved: removedIds, zonesRestored: restored.map((t) => t.id) }, removedIds, restored, battle: { battleId: Number(b.id), loserId: b.loser_id as string, winnerId: b.winner_id as string } };
      });
      if (out.removedIds?.length || out.restored?.length) zonesChanged(out.removedIds || [], out.restored || []);
      if (out.status === 200 && out.battle) await deps.progression?.onDisputeResolved({ ...out.battle, decision });
      res.status(out.status).json(out.body);
    })
  );
}
