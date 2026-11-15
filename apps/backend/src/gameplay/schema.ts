/**
 * Detects whether migrate-v8-gameplay.sql has been applied, so the same code
 * runs before and after the owner approves the migration. Write paths use the
 * new columns/tables only when present; read paths use to_jsonb(row) ->> 'col'
 * for optional columns, which returns NULL when the column does not exist.
 */
import type { Pool } from 'pg';

const RECHECK_MS = 5 * 60_000;

export function createGameplaySchema(pool: Pool) {
  let ready = false;
  let checkedAt = 0;
  let inFlight: Promise<boolean> | null = null;

  async function check(): Promise<boolean> {
    try {
      const r = await pool.query(
        `SELECT
           EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'runs' AND column_name = 'verification_status') AS runs_cols,
           EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'territories' AND column_name = 'min_lat') AS zone_cols,
           to_regclass('battles') IS NOT NULL AS battles,
           to_regclass('territory_captures') IS NOT NULL AS captures`
      );
      const x = r.rows[0];
      ready = !!(x.runs_cols && x.zone_cols && x.battles && x.captures);
      if (!ready) console.warn('[Gameplay] migrate-v8-gameplay.sql not applied: activity verification and battle history are not stored yet.');
    } catch {
      ready = false;
    }
    checkedAt = Date.now();
    return ready;
  }

  return {
    /** True when the v8 tables/columns exist. Cached; re-checked every 5 minutes while missing. */
    async isReady(): Promise<boolean> {
      if (ready || Date.now() - checkedAt < RECHECK_MS) return ready;
      if (!inFlight) inFlight = check().finally(() => (inFlight = null));
      return inFlight;
    },
    /** Call after a write fails with "undefined column/table" to fall back immediately. */
    markMissing() {
      ready = false;
      checkedAt = Date.now();
    },
  };
}

export type GameplaySchema = ReturnType<typeof createGameplaySchema>;
