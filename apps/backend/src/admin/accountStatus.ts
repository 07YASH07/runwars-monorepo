/**
 * Cached account-status lookup used by requireAuth, login and socket
 * connections. Statuses change rarely, so a short cache keeps this off the
 * hot path; admin status changes invalidate the entry immediately.
 */
import type { Pool } from 'pg';

const TTL_MS = 30_000;
const SCHEMA_RECHECK_MS = 5 * 60_000;

/** True when a Postgres error means the v6 admin migration has not been applied. */
export function isMigrationMissing(err: any): boolean {
  return err?.code === '42703' /* undefined_column */ || err?.code === '42P01' /* undefined_table */;
}

export function createAccountStatusCache(pool: Pool, isDbConnected: () => boolean) {
  const cache = new Map<string, { status: string | null; at: number }>();
  let schemaMissingSince = 0;

  async function get(userId: string): Promise<string | null> {
    const hit = cache.get(userId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.status;
    if (!isDbConnected()) return null;
    if (schemaMissingSince && Date.now() - schemaMissingSince < SCHEMA_RECHECK_MS) return null;
    try {
      const r = await pool.query('SELECT status FROM users WHERE id = $1', [userId]);
      const status: string | null = r.rows[0]?.status ?? null;
      schemaMissingSince = 0;
      cache.set(userId, { status, at: Date.now() });
      if (cache.size > 50_000) cache.clear();
      return status;
    } catch (err: any) {
      if (isMigrationMissing(err)) {
        if (!schemaMissingSince) console.warn('[AccountStatus] users.status missing — run migrate-v6-admin.sql to enable account status controls.');
        schemaMissingSince = Date.now();
        return null;
      }
      throw err;
    }
  }

  return {
    get,
    invalidate: (userId: string) => cache.delete(userId),
  };
}

export type AccountStatusCache = ReturnType<typeof createAccountStatusCache>;
