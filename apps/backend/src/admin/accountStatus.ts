/**
 * Cached account-state lookup used by requireAuth, login and socket
 * connections: whether the account still exists, its moderation status and
 * its session version (bumped by "log out everywhere", password changes and
 * deletion). State changes rarely, so a short cache keeps this off the hot
 * path; every change made by this server invalidates the entry immediately.
 *
 * Works on every schema generation:
 *   - before migrate-v6-admin.sql: existence only;
 *   - before migrate-v11-security.sql: existence + status;
 *   - after v11: existence + status + session version.
 */
import type { Pool } from 'pg';

const TTL_MS = 30_000;
const SCHEMA_RECHECK_MS = 5 * 60_000;

/** True when a Postgres error means a migration has not been applied. */
export function isMigrationMissing(err: any): boolean {
  return err?.code === '42703' /* undefined_column */ || err?.code === '42P01' /* undefined_table */;
}

export interface AccountState {
  exists: boolean;
  /** 'active' | 'suspended' | 'banned', or null before migrate-v6. */
  status: string | null;
  /** Tokens issued with a lower version are revoked. 0 before migrate-v11. */
  tokenVersion: number;
}

// Most capable query first; fall back when a column does not exist yet.
const QUERIES = [
  'SELECT status, token_version FROM users WHERE id = $1',
  'SELECT status, 0 AS token_version FROM users WHERE id = $1',
  'SELECT NULL::text AS status, 0 AS token_version FROM users WHERE id = $1',
];
const LEVEL_NOTES = [
  '',
  'users.token_version missing — run migrate-v11-security.sql to enable "log out everywhere" and session revocation.',
  'users.status missing — run migrate-v6-admin.sql to enable account status controls.',
];

export function createAccountStatusCache(pool: Pool, isDbConnected: () => boolean) {
  const cache = new Map<string, { state: AccountState; at: number }>();
  let level = 0;
  let downgradedAt = 0;

  async function load(userId: string): Promise<AccountState> {
    if (level > 0 && Date.now() - downgradedAt > SCHEMA_RECHECK_MS) level = 0;
    for (;;) {
      try {
        const r = await pool.query(QUERIES[level], [userId]);
        const row = r.rows[0];
        return row
          ? { exists: true, status: row.status ?? null, tokenVersion: Number(row.token_version) || 0 }
          : { exists: false, status: null, tokenVersion: 0 };
      } catch (err: any) {
        if (isMigrationMissing(err) && level < QUERIES.length - 1) {
          level++;
          if (Date.now() - downgradedAt > SCHEMA_RECHECK_MS) console.warn('[AccountStatus] ' + LEVEL_NOTES[level]);
          downgradedAt = Date.now();
          continue;
        }
        throw err;
      }
    }
  }

  /** Account state, or null when it cannot be determined (database offline). */
  async function getState(userId: string): Promise<AccountState | null> {
    const hit = cache.get(userId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.state;
    if (!isDbConnected()) return null;
    const state = await load(userId);
    cache.set(userId, { state, at: Date.now() });
    if (cache.size > 50_000) cache.clear();
    return state;
  }

  return {
    getState,
    /** Moderation status only (kept for existing callers). */
    get: async (userId: string): Promise<string | null> => (await getState(userId))?.status ?? null,
    invalidate: (userId: string) => cache.delete(userId),
  };
}

export type AccountStatusCache = ReturnType<typeof createAccountStatusCache>;
