/**
 * Battle and zone-history records (Phase 6). Writes are best-effort: a failure
 * to record history must never break a run or a zone claim, so errors are
 * logged and swallowed. Nothing is written until migrate-v8 is applied.
 */
import type { Pool, PoolClient } from 'pg';
import type { GameplaySchema } from './schema';

export const BATTLE_RULE = 'lifetime_distance_v1';

export interface ZoneSnapshot {
  id: string;
  ownerId: string;
  polygon: { latitude: number; longitude: number; timestamp?: number }[];
  areaSquareMeters: number;
  color: string;
  activityType: string;
  claimedAt: string;
  runId?: number | null;
}

export type CaptureEvent = 'claimed' | 'lost_in_battle' | 'removed_by_admin' | 'restored_by_admin';

export interface CaptureRow {
  territoryId: string;
  event: CaptureEvent;
  ownerId: string | null;
  battleId?: number | null;
  runId?: number | null;
  actorId?: string | null;
  area?: number | null;
  activityType?: string | null;
}

function isMissing(err: any) {
  return err?.code === '42703' || err?.code === '42P01';
}

export function createGameplayRecords(pool: Pool, schema: GameplaySchema) {
  async function insertCapture(db: Pool | PoolClient, c: CaptureRow) {
    await db.query(
      `INSERT INTO territory_captures (territory_id, event, owner_id, battle_id, run_id, actor_id, area_square_meters, activity_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [c.territoryId, c.event, c.ownerId, c.battleId ?? null, c.runId ?? null, c.actorId ?? null, c.area ?? null, c.activityType ?? null]
    );
  }

  return {
    /** Zone history entry. Pass a transaction client to write it atomically with the change. */
    async capture(c: CaptureRow, db: Pool | PoolClient = pool): Promise<void> {
      if (!(await schema.isReady())) return;
      try {
        await insertCapture(db, c);
      } catch (err: any) {
        if (isMissing(err)) schema.markMissing();
        if (db !== pool) throw err; // inside a transaction the caller decides
        console.error('[Gameplay] capture record failed:', err.message);
      }
    },

    /** Records one battle with the inputs that decided it. Returns its id, or null when not stored. */
    async battle(b: {
      attacker: ZoneSnapshot;
      defender: ZoneSnapshot;
      attackerValue: number;
      defenderValue: number;
      attackerWins: boolean;
    }): Promise<number | null> {
      if (!(await schema.isReady())) return null;
      const winner = b.attackerWins ? b.attacker.ownerId : b.defender.ownerId;
      const loser = b.attackerWins ? b.defender.ownerId : b.attacker.ownerId;
      try {
        const r = await pool.query(
          `INSERT INTO battles (attacker_id, defender_id, winner_id, loser_id, outcome, rule, attacker_value, defender_value,
                                attacker_run_id, attacker_territory_id, defender_territory_id, attacker_zone, defender_zone)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
          [
            b.attacker.ownerId,
            b.defender.ownerId,
            winner,
            loser,
            b.attackerWins ? 'attacker_won' : 'defender_held',
            BATTLE_RULE,
            b.attackerValue,
            b.defenderValue,
            b.attacker.runId ?? null,
            b.attacker.id,
            b.defender.id,
            JSON.stringify(b.attacker),
            JSON.stringify(b.defender),
          ]
        );
        const id = Number(r.rows[0].id);
        if (b.attackerWins) {
          await insertCapture(pool, {
            territoryId: b.defender.id,
            event: 'lost_in_battle',
            ownerId: b.defender.ownerId,
            battleId: id,
            area: b.defender.areaSquareMeters,
            activityType: b.defender.activityType,
          });
        }
        return id;
      } catch (err: any) {
        if (isMissing(err)) schema.markMissing();
        console.error('[Gameplay] battle record failed:', err.message);
        return null;
      }
    },
  };
}

export type GameplayRecords = ReturnType<typeof createGameplayRecords>;
