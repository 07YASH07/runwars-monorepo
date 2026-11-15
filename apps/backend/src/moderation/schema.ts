/**
 * Detects whether migrate-v9-moderation.sql has been applied. Reporting and
 * moderation answer 503 until it is; nothing else depends on these tables.
 */
import type { Pool } from 'pg';

const RECHECK_MS = 5 * 60_000;

export function createModerationSchema(pool: Pool) {
  let ready = false;
  let checkedAt = 0;
  return {
    async isReady(): Promise<boolean> {
      if (ready || Date.now() - checkedAt < RECHECK_MS) return ready;
      try {
        const r = await pool.query(`SELECT to_regclass('reports') IS NOT NULL AND to_regclass('moderation_actions') IS NOT NULL AS ok`);
        ready = !!r.rows[0].ok;
      } catch {
        ready = false;
      }
      checkedAt = Date.now();
      return ready;
    },
    markMissing() {
      ready = false;
      checkedAt = Date.now();
    },
  };
}

export type ModerationSchema = ReturnType<typeof createModerationSchema>;

export const MODERATION_PENDING = {
  error: 'Reporting and moderation are not switched on yet.',
  code: 'MODERATION_MIGRATION_PENDING',
};
