/**
 * Admin: seasons and push campaigns (Phase 8).
 *
 * Seasons (seasons.manage): create, edit while upcoming, finalize after the
 * end (freezes standings and tells participants their final rank).
 * Campaigns (push.send): preview the audience, then send an in-app
 * notification to every recipient plus an Expo push to those with a device
 * token. The send must repeat the previewed recipient count, so an audience
 * that changed since the preview is never sent by accident. Everything is
 * audited. EXPO_PUSH_DISABLED=1 counts push targets without contacting Expo.
 */
import type express from 'express';
import type { Pool } from 'pg';
import type { AdminGuard } from './adminAuth';
import { writeAudit } from './adminAuth';
import type { Progression } from '../progression/engine';
import { activePlayer, competitiveRun, xpForLevel } from '../progression/policy';
import { windowTotalsSql } from '../progression/rankings';
import { seasonState } from '../routes/progression';
import { CURSOR_SQL, nextCursor, parseCursor, parseLimit } from '../routes/pagination';

const MAX_SEASON_DAYS = 366;
const PENDING = { error: 'Seasons and campaigns need the v10 database migration.', code: 'PROGRESSION_MIGRATION_PENDING' };

interface Audience {
  activeDays?: number;
  minLevel?: number;
  seasonId?: number;
}

function parseAudience(raw: any): Audience | string {
  const a: Audience = {};
  if (raw == null || typeof raw !== 'object') return 'Audience must be an object.';
  if (raw.activeDays !== undefined) {
    const n = Number(raw.activeDays);
    if (!Number.isInteger(n) || n < 1 || n > 365) return 'activeDays must be 1–365.';
    a.activeDays = n;
  }
  if (raw.minLevel !== undefined) {
    const n = Number(raw.minLevel);
    if (!Number.isInteger(n) || n < 2 || n > 100) return 'minLevel must be 2–100.';
    a.minLevel = n;
  }
  if (raw.seasonId !== undefined) {
    const n = Number(raw.seasonId);
    if (!Number.isInteger(n) || n < 1) return 'Invalid seasonId.';
    a.seasonId = n;
  }
  return a;
}

/** WHERE clause (on users u) for an audience. Only active accounts are ever included. */
function audienceWhere(a: Audience, params: unknown[]): string {
  const where = [activePlayer('u')];
  if (a.activeDays) {
    const p = `$${params.push(a.activeDays)}`;
    where.push(`(EXISTS (SELECT 1 FROM runs r WHERE r.user_id = u.id AND r.created_at > NOW() - make_interval(days => ${p}::int))
                OR EXISTS (SELECT 1 FROM posts p WHERE p.user_id = u.id AND p.created_at > NOW() - make_interval(days => ${p}::int)))`);
  }
  if (a.minLevel) where.push(`(SELECT COALESCE(SUM(amount), 0) FROM xp_events x WHERE x.user_id = u.id) >= $${params.push(xpForLevel(a.minLevel))}`);
  if (a.seasonId) {
    where.push(`EXISTS (SELECT 1 FROM runs r JOIN seasons s ON s.id = $${params.push(a.seasonId)}
                         WHERE r.user_id = u.id AND r.created_at >= s.starts_at AND r.created_at < s.ends_at AND ${competitiveRun('r')})`);
  }
  return where.join(' AND ');
}

/** Sends Expo pushes in batches of 100; returns how many Expo accepted. */
async function sendExpo(tokens: string[], title: string, body: string, link: string | null) {
  if (process.env.EXPO_PUSH_DISABLED === '1') return { sent: 0, failed: 0, disabled: true };
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100).map((to) => ({ to, title, body, sound: 'default', data: link ? { link } : {} }));
    try {
      const r = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(batch) });
      const j: any = await r.json().catch(() => null);
      const tickets: any[] = Array.isArray(j?.data) ? j.data : [];
      const ok = tickets.filter((t) => t?.status === 'ok').length;
      sent += ok;
      failed += batch.length - ok;
    } catch {
      failed += batch.length;
    }
  }
  return { sent, failed, disabled: false };
}

export function registerProgressionAdminRoutes(app: express.Express, deps: { pool: Pool; guard: AdminGuard; progression: Progression }) {
  const { pool, guard, progression } = deps;

  const handle =
    (fn: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
    async (req, res) => {
      try {
        if (!(await progression.isReady())) return res.status(503).json(PENDING);
        await fn(req, res);
      } catch (err: any) {
        console.error('[Admin progression]', req.method, req.path, err.message);
        if (!res.headersSent) res.status(500).json({ error: 'Request failed.' });
      }
    };

  // ── Seasons ────────────────────────────────────────────────────────────────

  const parseSeason = (b: any, partial: boolean) => {
    const out: { name?: string; startsAt?: Date; endsAt?: Date } = {};
    if (b?.name !== undefined || !partial) {
      const n = typeof b?.name === 'string' ? b.name.trim() : '';
      if (n.length < 3 || n.length > 80) return 'Name must be 3–80 characters.';
      out.name = n;
    }
    for (const k of ['startsAt', 'endsAt'] as const) {
      if (b?.[k] !== undefined || !partial) {
        const d = new Date(b?.[k]);
        if (Number.isNaN(d.getTime())) return `Invalid ${k}.`;
        out[k] = d;
      }
    }
    return out;
  };

  async function overlaps(start: Date, end: Date, exceptId: number | null) {
    const r = await pool.query(`SELECT id, name FROM seasons WHERE starts_at < $2 AND ends_at > $1 AND id <> COALESCE($3, -1) LIMIT 1`, [start, end, exceptId]);
    return r.rows[0] || null;
  }

  app.get(
    '/api/admin/seasons',
    guard.requirePermission('seasons.manage'),
    handle(async (_req, res) => {
      const { rows } = await pool.query(
        `SELECT s.*, (SELECT COUNT(*) FROM season_standings WHERE season_id = s.id)::int AS standings FROM seasons s ORDER BY s.starts_at DESC LIMIT 100`
      );
      res.json({ items: rows.map((s) => ({ ...s, state: seasonState(s) })) });
    })
  );

  app.post(
    '/api/admin/seasons',
    guard.requirePermission('seasons.manage'),
    handle(async (req, res) => {
      const p = parseSeason(req.body, false);
      if (typeof p === 'string') return res.status(400).json({ error: p });
      if (p.endsAt! <= p.startsAt!) return res.status(400).json({ error: 'The season must end after it starts.' });
      if ((p.endsAt!.getTime() - p.startsAt!.getTime()) / 86400000 > MAX_SEASON_DAYS) return res.status(400).json({ error: `Seasons can last at most ${MAX_SEASON_DAYS} days.` });
      const clash = await overlaps(p.startsAt!, p.endsAt!, null);
      if (clash) return res.status(409).json({ error: `Overlaps with “${clash.name}”.`, code: 'OVERLAP' });
      const r = await pool.query(`INSERT INTO seasons (name, starts_at, ends_at, created_by) VALUES ($1, $2, $3, $4) RETURNING *`, [p.name, p.startsAt, p.endsAt, req.admin!.id]);
      await writeAudit(pool, req, { action: 'season.create', targetType: 'season', targetId: String(r.rows[0].id), details: { name: p.name, startsAt: p.startsAt, endsAt: p.endsAt } });
      res.status(201).json({ ...r.rows[0], state: seasonState(r.rows[0]) });
    })
  );

  app.patch(
    '/api/admin/seasons/:id',
    guard.requirePermission('seasons.manage'),
    handle(async (req, res) => {
      if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'Season not found.' });
      const cur = (await pool.query('SELECT * FROM seasons WHERE id = $1', [req.params.id])).rows[0];
      if (!cur) return res.status(404).json({ error: 'Season not found.' });
      const state = seasonState(cur);
      if (state === 'finalized' || state === 'ended') return res.status(409).json({ error: 'Ended seasons cannot be changed.', code: 'ENDED' });
      const p = parseSeason(req.body, true);
      if (typeof p === 'string') return res.status(400).json({ error: p });
      if (state === 'active' && p.startsAt && p.startsAt.getTime() !== new Date(cur.starts_at).getTime()) {
        return res.status(409).json({ error: 'The start of a running season cannot be moved.', code: 'STARTED' });
      }
      const start = p.startsAt ?? new Date(cur.starts_at);
      const end = p.endsAt ?? new Date(cur.ends_at);
      if (end <= start) return res.status(400).json({ error: 'The season must end after it starts.' });
      if (state === 'active' && end.getTime() <= Date.now()) return res.status(400).json({ error: 'A running season must end in the future.' });
      const clash = await overlaps(start, end, cur.id);
      if (clash) return res.status(409).json({ error: `Overlaps with “${clash.name}”.`, code: 'OVERLAP' });
      const r = await pool.query(`UPDATE seasons SET name = $2, starts_at = $3, ends_at = $4 WHERE id = $1 RETURNING *`, [cur.id, p.name ?? cur.name, start, end]);
      await writeAudit(pool, req, { action: 'season.update', targetType: 'season', targetId: String(cur.id), details: { before: { name: cur.name, starts_at: cur.starts_at, ends_at: cur.ends_at }, after: { name: r.rows[0].name, starts_at: start, ends_at: end } } });
      res.json({ ...r.rows[0], state: seasonState(r.rows[0]) });
    })
  );

  app.post(
    '/api/admin/seasons/:id/finalize',
    guard.requirePermission('seasons.manage'),
    handle(async (req, res) => {
      if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'Season not found.' });
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const s = (await c.query('SELECT * FROM seasons WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
        if (!s) {
          await c.query('ROLLBACK');
          return res.status(404).json({ error: 'Season not found.' });
        }
        const state = seasonState(s);
        if (state !== 'ended') {
          await c.query('ROLLBACK');
          return res.status(409).json({ error: state === 'finalized' ? 'This season is already finalized.' : 'A season can be finalized only after it ends.', code: state === 'finalized' ? 'ALREADY_FINAL' : 'NOT_ENDED' });
        }
        // Freeze standings, ranked by XP earned during the season.
        const ins = await c.query(
          `${windowTotalsSql()}
           INSERT INTO season_standings (season_id, user_id, rank, xp, distance_meters, activities, zones)
           SELECT $3::int, user_id, RANK() OVER (ORDER BY xp DESC, distance DESC)::int, xp, distance, activities, zones FROM totals
            WHERE xp > 0 OR distance > 0`,
          [new Date(s.starts_at).toISOString(), new Date(s.ends_at).toISOString(), s.id]
        );
        await c.query(`UPDATE seasons SET finalized_at = NOW(), finalized_by = $2 WHERE id = $1`, [s.id, req.admin!.id]);
        await c.query(
          `INSERT INTO notifications (user_id, kind, title, body, link, data)
           SELECT user_id, 'season_final', $2::varchar, 'You finished #' || rank || ' with ' || xp || ' XP. Thanks for playing!', '/leaderboard', jsonb_build_object('seasonId', $1::int, 'rank', rank)
             FROM season_standings WHERE season_id = $1`,
          [s.id, `${s.name} has ended`.slice(0, 120)]
        );
        await writeAudit(c, req, { action: 'season.finalize', targetType: 'season', targetId: String(s.id), details: { participants: ins.rowCount } });
        await c.query('COMMIT');
        res.json({ success: true, participants: ins.rowCount });
      } catch (err) {
        await c.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        c.release();
      }
    })
  );

  // ── Campaigns ──────────────────────────────────────────────────────────────

  async function countAudience(a: Audience) {
    const params: unknown[] = [];
    const where = audienceWhere(a, params);
    const r = await pool.query(
      `SELECT COUNT(*)::int AS recipients,
              COUNT(*) FILTER (WHERE u.expo_push_token LIKE 'ExponentPushToken%')::int AS push_targets
         FROM users u WHERE ${where}`,
      params
    );
    return r.rows[0] as { recipients: number; push_targets: number };
  }

  app.post(
    '/api/admin/campaigns/preview',
    guard.requirePermission('push.send'),
    handle(async (req, res) => {
      const a = parseAudience(req.body?.audience ?? {});
      if (typeof a === 'string') return res.status(400).json({ error: a });
      res.json({ audience: a, ...(await countAudience(a)), pushDisabled: process.env.EXPO_PUSH_DISABLED === '1' });
    })
  );

  app.post(
    '/api/admin/campaigns',
    guard.requirePermission('push.send'),
    handle(async (req, res) => {
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
      const link = typeof req.body?.link === 'string' && req.body.link.trim() ? req.body.link.trim() : null;
      if (title.length < 3 || title.length > 120) return res.status(400).json({ error: 'Title must be 3–120 characters.' });
      if (body.length < 3 || body.length > 500) return res.status(400).json({ error: 'Message must be 3–500 characters.' });
      if (link && (!/^\/[\w\-/?=&.%]*$/.test(link) || link.startsWith('//') || link.length > 200)) return res.status(400).json({ error: 'Link must be a page on this site, like /leaderboard.' });
      const a = parseAudience(req.body?.audience ?? {});
      if (typeof a === 'string') return res.status(400).json({ error: a });
      const now = await countAudience(a);
      if (now.recipients === 0) return res.status(400).json({ error: 'This audience is empty.', code: 'EMPTY' });
      if (Number(req.body?.expectedRecipients) !== now.recipients) {
        return res.status(409).json({ error: `The audience is now ${now.recipients} players. Preview again before sending.`, code: 'AUDIENCE_CHANGED', ...now });
      }

      const c = await pool.connect();
      let campaignId: number;
      let tokens: string[];
      try {
        await c.query('BEGIN');
        const camp = await c.query(
          `INSERT INTO push_campaigns (created_by, title, body, link, audience, recipients, push_targets) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [req.admin!.id, title, body, link, JSON.stringify(a), now.recipients, now.push_targets]
        );
        campaignId = camp.rows[0].id;
        const params: unknown[] = [title, body, link, campaignId];
        const where = audienceWhere(a, params);
        await c.query(
          `INSERT INTO notifications (user_id, kind, title, body, link, campaign_id) SELECT u.id, 'campaign', $1::varchar, $2::varchar, $3::varchar, $4::int FROM users u WHERE ${where}`,
          params
        );
        const tp: unknown[] = [];
        tokens = (await c.query(`SELECT u.expo_push_token AS t FROM users u WHERE ${audienceWhere(a, tp)} AND u.expo_push_token LIKE 'ExponentPushToken%'`, tp)).rows.map((r) => r.t);
        await writeAudit(c, req, { action: 'campaign.send', targetType: 'campaign', targetId: String(campaignId), details: { title, audience: a, recipients: now.recipients, pushTargets: tokens.length } });
        await c.query('COMMIT');
      } catch (err) {
        await c.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        c.release();
      }
      const push = await sendExpo(tokens, title, body, link);
      await pool.query(`UPDATE push_campaigns SET push_sent = $2, push_failed = $3 WHERE id = $1`, [campaignId, push.sent, push.failed]);
      res.status(201).json({ id: campaignId, recipients: now.recipients, pushTargets: tokens.length, pushSent: push.sent, pushFailed: push.failed, pushDisabled: push.disabled });
    })
  );

  app.get(
    '/api/admin/campaigns',
    guard.requirePermission('push.send'),
    handle(async (req, res) => {
      const limit = parseLimit(req.query.limit);
      const cursor = parseCursor(req.query.before, /^\d{1,9}$/);
      if (cursor === 'invalid') return res.status(400).json({ error: 'Invalid cursor.' });
      const params: unknown[] = [limit + 1];
      const where = cursor ? `WHERE (c.created_at, c.id) < ($${params.push(cursor.at)}::timestamptz, $${params.push(cursor.id)}::int)` : '';
      const { rows } = await pool.query(
        `SELECT c.*, u.display_name AS created_by_name,
                (SELECT COUNT(*) FROM notifications n WHERE n.campaign_id = c.id AND n.read_at IS NOT NULL)::int AS read_count,
                to_char(c.created_at AT TIME ZONE 'UTC', ${CURSOR_SQL}) AS cursor_at
           FROM push_campaigns c LEFT JOIN users u ON u.id = c.created_by ${where}
          ORDER BY c.created_at DESC, c.id DESC LIMIT $1`,
        params
      );
      res.json({ items: rows.slice(0, limit).map(({ cursor_at: _c, ...r }) => r), nextCursor: nextCursor(rows, limit) });
    })
  );
}
