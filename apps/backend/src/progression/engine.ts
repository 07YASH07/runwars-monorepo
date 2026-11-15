/**
 * Progression engine (Phase 8): XP ledger, levels, streaks, achievements and
 * in-app notifications. Called from gameplay, review and moderation code.
 *
 * Every hook is best-effort: progression must never break a run, a claim or
 * an admin action, so errors are logged and swallowed. Nothing is written
 * until migrate-v10 (and v8, for verification) is applied.
 */
import type { Pool, PoolClient } from 'pg';
import { XP_RULES, achievementRun, activityXp, levelFor } from './policy';

type Db = Pool | PoolClient;
const RECHECK_MS = 5 * 60_000;

export interface NotificationInput {
  kind: string;
  title: string;
  body: string;
  link?: string | null;
  data?: Record<string, unknown>;
}

export function createProgression(pool: Pool) {
  let ready = false;
  let checkedAt = 0;

  async function isReady(): Promise<boolean> {
    if (ready || Date.now() - checkedAt < RECHECK_MS) return ready;
    try {
      const r = await pool.query(
        `SELECT to_regclass('xp_events') IS NOT NULL AND to_regclass('achievements') IS NOT NULL
                AND to_regclass('notifications') IS NOT NULL AND to_regclass('seasons') IS NOT NULL
                AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'runs' AND column_name = 'verification_status') AS ok`
      );
      ready = !!r.rows[0].ok;
      if (!ready) console.warn('[Progression] migrate-v10-progression.sql (and v8) not applied: XP, achievements and notifications are off.');
    } catch {
      ready = false;
    }
    checkedAt = Date.now();
    return ready;
  }

  const safe = async (label: string, fn: () => Promise<void>) => {
    try {
      if (await isReady()) await fn();
    } catch (err: any) {
      console.error(`[Progression] ${label} failed:`, err.message);
    }
  };

  async function notify(userId: string, n: NotificationInput, db: Db = pool) {
    await db.query(
      `INSERT INTO notifications (user_id, kind, title, body, link, data) VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, n.kind, n.title.slice(0, 120), n.body.slice(0, 500), n.link ?? null, JSON.stringify(n.data ?? {})]
    );
  }

  async function totalXp(userId: string, db: Db = pool): Promise<number> {
    const r = await db.query(`SELECT COALESCE(SUM(amount), 0)::int AS xp FROM xp_events WHERE user_id = $1`, [userId]);
    return r.rows[0].xp;
  }

  /** Awards XP once per source. Announces level-ups. Returns true when awarded. */
  async function award(userId: string, kind: string, sourceType: string, sourceId: string, amount: number): Promise<boolean> {
    if (amount <= 0) return false;
    const r = await pool.query(
      `INSERT INTO xp_events (user_id, kind, amount, source_type, source_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, kind, source_type, source_id) WHERE reverses_event_id IS NULL DO NOTHING RETURNING id`,
      [userId, kind, amount, sourceType, sourceId]
    );
    if (!r.rowCount) return false;
    const after = await totalXp(userId);
    const before = after - amount;
    if (levelFor(after) > levelFor(before)) {
      await notify(userId, {
        kind: 'level_up',
        title: `Level ${levelFor(after)} reached!`,
        body: `You now have ${after} XP. Keep going to reach level ${levelFor(after) + 1}.`,
        link: '/app',
        data: { level: levelFor(after), xp: after },
      });
    }
    return true;
  }

  /** Reverses the award for one source (if it exists and was not reversed). */
  async function reverse(userId: string, kind: string, sourceType: string, sourceId: string): Promise<number> {
    const r = await pool.query(
      `INSERT INTO xp_events (user_id, kind, amount, source_type, source_id, reverses_event_id)
       SELECT e.user_id, 'reversal', -e.amount, e.source_type, e.source_id, e.id
         FROM xp_events e
        WHERE e.user_id = $1 AND e.kind = $2 AND e.source_type = $3 AND e.source_id = $4 AND e.reverses_event_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM xp_events x WHERE x.reverses_event_id = e.id)
       ON CONFLICT (reverses_event_id) WHERE reverses_event_id IS NOT NULL DO NOTHING
       RETURNING amount`,
      [userId, kind, sourceType, sourceId]
    );
    return r.rows.reduce((s, x) => s + x.amount, 0);
  }

  /** Current values of every achievement metric for one player. */
  async function metrics(userId: string) {
    const r = await pool.query(
      `WITH counted AS (SELECT distance_meters, created_at FROM runs r WHERE r.user_id = $1 AND ${achievementRun('r')}),
            days AS (SELECT DISTINCT (created_at AT TIME ZONE 'UTC')::date AS d FROM counted),
            islands AS (SELECT d, d - (ROW_NUMBER() OVER (ORDER BY d))::int AS grp FROM days),
            streaks AS (SELECT MIN(d) AS first_day, MAX(d) AS last_day, COUNT(*)::int AS len FROM islands GROUP BY grp)
       SELECT (SELECT COUNT(*) FROM counted)::int AS activities,
              (SELECT COALESCE(SUM(distance_meters), 0) FROM counted)::float / 1000 AS total_km,
              (SELECT COALESCE(MAX(distance_meters), 0) FROM counted)::float / 1000 AS longest_km,
              (SELECT COUNT(*) FROM territories WHERE owner_id = $1)::int AS zones_held,
              (SELECT COUNT(*) FROM posts WHERE user_id = $1 AND post_type = 'user')::int AS posts,
              (SELECT COUNT(*) FROM followers WHERE following_id = $1)::int AS followers,
              (SELECT COUNT(*) FROM battles WHERE winner_id = $1 AND dispute_status <> 'overturned')::int AS battles_won,
              (SELECT COALESCE(MAX(len), 0) FROM streaks)::int AS streak_days,
              (SELECT COALESCE(MAX(len) FILTER (WHERE last_day >= (NOW() AT TIME ZONE 'UTC')::date - 1), 0) FROM streaks)::int AS current_streak,
              (SELECT COALESCE(SUM(amount), 0) FROM xp_events WHERE user_id = $1)::int AS xp`,
      [userId]
    );
    const m = r.rows[0];
    return { ...m, level: levelFor(m.xp) } as Record<string, number>;
  }

  /** Unlocks newly reached achievements (XP reward + notification). */
  async function checkAchievements(userId: string) {
    for (let pass = 0; pass < 2; pass++) {
      const m = await metrics(userId);
      const due = await pool.query(
        `SELECT a.code, a.title, a.icon, a.metric, a.threshold, a.xp_reward FROM achievements a
          WHERE a.active AND NOT EXISTS (SELECT 1 FROM user_achievements u WHERE u.user_id = $1 AND u.code = a.code)
          ORDER BY a.sort_order`,
        [userId]
      );
      let unlocked = 0;
      for (const a of due.rows) {
        if ((m[a.metric] ?? 0) < a.threshold) continue;
        const ins = await pool.query(
          `INSERT INTO user_achievements (user_id, code) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING unlocked_at`,
          [userId, a.code]
        );
        if (!ins.rowCount) continue;
        unlocked++;
        await notify(userId, {
          kind: 'achievement',
          title: `${a.icon} Achievement unlocked: ${a.title}`,
          body: a.xp_reward ? `You earned ${a.xp_reward} XP.` : 'Nice work!',
          link: '/app',
          data: { code: a.code },
        });
        await award(userId, 'achievement', 'achievement', a.code, a.xp_reward);
      }
      if (!unlocked) break; // a level achievement may unlock after achievement XP; check once more
    }
  }

  return {
    isReady,
    notify,
    totalXp,
    metrics,

    async onActivity(userId: string, runId: number | null, status: string | null, distanceMeters: number) {
      await safe('onActivity', async () => {
        if (runId && status === 'verified') await award(userId, 'activity', 'run', String(runId), activityXp(distanceMeters));
        await checkAchievements(userId);
      });
    },

    async onZoneClaimed(userId: string, territoryId: string, runId: number | null) {
      await safe('onZoneClaimed', async () => {
        // Zones from flagged activities earn XP only once the activity is approved.
        if (runId) {
          const r = await pool.query(`SELECT verification_status FROM runs WHERE id = $1`, [runId]);
          if (r.rows[0]?.verification_status !== 'verified') return checkAchievements(userId);
        }
        await award(userId, 'zone_claimed', 'territory', territoryId, XP_RULES.zoneClaimed);
        await checkAchievements(userId);
      });
    },

    async onBattle(b: { battleId: number | null; winnerId: string; loserId: string; attackerWon: boolean }) {
      await safe('onBattle', async () => {
        if (!b.battleId) return;
        const names = await pool.query(`SELECT id, display_name FROM users WHERE id = ANY($1)`, [[b.winnerId, b.loserId]]);
        const nameOf = (id: string) => names.rows.find((r) => r.id === id)?.display_name || 'another runner';
        const winnerName = nameOf(b.winnerId);
        const loserName = nameOf(b.loserId);
        await award(b.winnerId, 'battle_won', 'battle', String(b.battleId), XP_RULES.battleWon);
        await notify(b.winnerId, {
          kind: 'battle_won',
          title: b.attackerWon ? `You took ${loserName}’s zone` : `You defended your zone`,
          body: `You won a zone battle against ${loserName} and earned ${XP_RULES.battleWon} XP.`,
          link: '/app/battles',
          data: { battleId: b.battleId },
        });
        await notify(b.loserId, {
          kind: 'battle_lost',
          title: b.attackerWon ? `${winnerName} took your zone` : `Your attack on ${winnerName}’s zone failed`,
          body: 'If something looks wrong, you can dispute this result within 7 days.',
          link: '/app/battles',
          data: { battleId: b.battleId },
        });
        await checkAchievements(b.winnerId);
      });
    },

    async onRunReviewed(userId: string, runId: number, decision: 'verify' | 'reject', removedZoneIds: string[]) {
      await safe('onRunReviewed', async () => {
        if (decision === 'verify') {
          const r = await pool.query(`SELECT distance_meters FROM runs WHERE id = $1`, [runId]);
          await award(userId, 'activity', 'run', String(runId), activityXp(r.rows[0]?.distance_meters || 0));
          const zones = await pool.query(`SELECT id FROM territories WHERE run_id = $1`, [runId]);
          for (const z of zones.rows) await award(userId, 'zone_claimed', 'territory', z.id, XP_RULES.zoneClaimed);
          await notify(userId, { kind: 'activity_reviewed', title: 'Activity approved', body: 'One of your activities was reviewed and now counts toward XP and rankings.', link: '/app/activities', data: { runId } });
          await checkAchievements(userId);
        } else {
          let lost = await reverse(userId, 'activity', 'run', String(runId));
          for (const z of removedZoneIds) lost += await reverse(userId, 'zone_claimed', 'territory', z);
          await notify(userId, {
            kind: 'activity_reviewed',
            title: 'Activity not counted',
            body: `One of your activities was reviewed and doesn’t count toward XP or rankings${lost ? ` (${-lost} XP removed)` : ''}. Contact support if you think this is a mistake.`,
            link: '/app/activities',
            data: { runId },
          });
        }
      });
    },

    async onDisputeResolved(b: { battleId: number; loserId: string; winnerId: string; decision: 'uphold' | 'overturn' }) {
      await safe('onDisputeResolved', async () => {
        if (b.decision === 'overturn') await reverse(b.winnerId, 'battle_won', 'battle', String(b.battleId));
        await notify(b.loserId, {
          kind: 'dispute_resolved',
          title: b.decision === 'overturn' ? 'Your dispute was accepted' : 'Your dispute was reviewed',
          body: b.decision === 'overturn' ? 'The battle result was overturned and your zone was restored.' : 'After review, the battle result stands.',
          link: '/app/battles',
          data: { battleId: b.battleId },
        });
      });
    },

    async onReportsResolved(reporterIds: string[], status: 'actioned' | 'dismissed') {
      await safe('onReportsResolved', async () => {
        for (const id of new Set(reporterIds)) {
          await notify(id, {
            kind: 'report_resolved',
            title: 'Thanks for your report',
            body: status === 'actioned' ? 'Our team reviewed it and took action.' : 'Our team reviewed it and found that it doesn’t break our rules.',
            link: '/app/reports',
          });
        }
      });
    },

    /** Recomputes achievements on demand (e.g. when a player opens their achievements). */
    async refreshAchievements(userId: string) {
      await safe('refreshAchievements', () => checkAchievements(userId));
    },
  };
}

export type Progression = ReturnType<typeof createProgression>;
