/**
 * Permanent account deletion (Phase 9), shared by self-service deletion and
 * the admin "delete user" action.
 *
 * Removed: the users row and, through ON DELETE CASCADE, the player's
 * activities and routes, zones, posts (with everyone's likes and comments on
 * them), their own likes, comments and follows. Tables that deliberately
 * have no foreign key are cleaned explicitly: XP history, achievements,
 * notifications and season standings.
 *
 * Kept, because other people's records depend on them, and stripped of
 * personal data where possible:
 *   - battles: kept for the other player's history; the deleted player's
 *     zone outline (location data) is erased from the snapshot.
 *   - zone history (territory_captures): ids and areas only, no geometry.
 *   - reports, moderation actions and the admin audit log: safety and
 *     accountability records (append-only where enforced by the database).
 *
 * Photos in Firebase Storage are removed only when
 * ACCOUNT_DELETION_STORAGE_PURGE=1 and Firebase Admin credentials are
 * configured; otherwise the deletion record says so, for manual follow-up.
 */
import type { Pool, PoolClient } from 'pg';
import { deleteStoragePrefix, firebaseCustomTokensEnabled } from '../auth';

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const STORAGE_FOLDERS = ['post-images', 'avatar-images', 'cover-images'];

async function tableExists(db: PoolClient, name: string): Promise<boolean> {
  const r = await db.query('SELECT to_regclass($1) IS NOT NULL AS ok', [name]);
  return !!r.rows[0]?.ok;
}

async function count(db: PoolClient, sql: string, params: unknown[]): Promise<number> {
  return (await db.query(sql, params)).rows[0]?.n ?? 0;
}

/**
 * Removes the account and its data. Must run inside the caller's
 * transaction, with the users row already locked (SELECT ... FOR UPDATE).
 * Returns the number of rows removed or scrubbed per table.
 */
export async function removeAccountData(db: PoolClient, userId: string): Promise<Record<string, number>> {
  const removed: Record<string, number> = {};
  const id = [userId];
  removed.activities = await count(db, 'SELECT COUNT(*)::int n FROM runs WHERE user_id = $1', id);
  removed.zones = await count(db, 'SELECT COUNT(*)::int n FROM territories WHERE owner_id = $1', id);
  removed.posts = await count(db, 'SELECT COUNT(*)::int n FROM posts WHERE user_id = $1', id);
  removed.comments = await count(db, 'SELECT COUNT(*)::int n FROM comments WHERE user_id = $1', id);
  removed.likes = await count(db, 'SELECT COUNT(*)::int n FROM likes WHERE user_id = $1', id);
  removed.follows = await count(db, 'SELECT COUNT(*)::int n FROM followers WHERE follower_id = $1 OR following_id = $1', id);

  // Tables without a foreign key to users (later migrations): clean explicitly.
  for (const [key, table] of [
    ['xpEvents', 'xp_events'],
    ['achievements', 'user_achievements'],
    ['notifications', 'notifications'],
    ['seasonStandings', 'season_standings'],
  ] as const) {
    if (await tableExists(db, table)) {
      removed[key] = (await db.query(`DELETE FROM ${table} WHERE user_id = $1`, id)).rowCount ?? 0;
    }
  }
  if (await tableExists(db, 'battles')) {
    // Keep the battle for the other player; erase this player's zone outline.
    const a = await db.query(
      `UPDATE battles SET attacker_zone = attacker_zone || '{"polygon": [], "redacted": true}'::jsonb
        WHERE attacker_id = $1 AND attacker_zone ? 'polygon'`,
      id
    );
    const d = await db.query(
      `UPDATE battles SET defender_zone = defender_zone || '{"polygon": [], "redacted": true}'::jsonb
        WHERE defender_id = $1 AND defender_zone ? 'polygon'`,
      id
    );
    removed.battleOutlinesErased = (a.rowCount ?? 0) + (d.rowCount ?? 0);
  }

  const del = await db.query('DELETE FROM users WHERE id = $1', id);
  if (del.rowCount !== 1) throw new Error('account row was not deleted');
  return removed;
}

/** Writes the deletion record (after migrate-v11). Returns its id, or null before the migration. */
export async function recordDeletion(
  db: PoolClient,
  e: { userId: string; method: 'self_service' | 'admin'; actorId?: string | null; removed: Record<string, number> }
): Promise<number | null> {
  if (!(await tableExists(db, 'account_deletion_requests'))) return null;
  const r = await db.query(
    `INSERT INTO account_deletion_requests (user_id, method, actor_id, removed, completed_at)
     VALUES ($1, $2, $3, $4::jsonb, NOW()) RETURNING id`,
    [e.userId, e.method, e.actorId ?? null, JSON.stringify(e.removed)]
  );
  return Number(r.rows[0].id);
}

export type StorageOutcome = { status: 'not_configured' | 'completed' | 'failed'; detail: string };

/** Removes the player's uploaded photos, when enabled. Never throws. */
export async function purgeUserStorage(userId: string, bucket: string): Promise<StorageOutcome> {
  if (process.env.ACCOUNT_DELETION_STORAGE_PURGE !== '1') {
    return { status: 'not_configured', detail: 'ACCOUNT_DELETION_STORAGE_PURGE is off; photos need manual removal.' };
  }
  // Never build a storage prefix from an unexpected id (an empty id would match other folders).
  if (!SAFE_ID.test(userId)) return { status: 'failed', detail: 'unexpected user id format' };
  try {
    if (!firebaseCustomTokensEnabled()) return { status: 'not_configured', detail: 'Firebase Admin credentials are not configured.' };
    for (const folder of STORAGE_FOLDERS) await deleteStoragePrefix(bucket, `${folder}/${userId}/`);
    return { status: 'completed', detail: STORAGE_FOLDERS.map((f) => `${f}/${userId}/`).join(', ') };
  } catch (err: any) {
    console.error('[AccountDeletion] storage purge failed:', err?.message);
    return { status: 'failed', detail: String(err?.message || err).slice(0, 300) };
  }
}

/** Stores the storage outcome on the deletion record (best effort). */
export async function recordStorageOutcome(pool: Pool, recordId: number | null, outcome: StorageOutcome) {
  if (!recordId) return;
  await pool
    .query('UPDATE account_deletion_requests SET storage_status = $2, storage_detail = $3 WHERE id = $1', [recordId, outcome.status, outcome.detail])
    .catch((err) => console.error('[AccountDeletion] could not record storage outcome:', err.message));
}
