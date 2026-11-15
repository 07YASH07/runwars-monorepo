/**
 * Reading, removing and restoring moderated content (Phase 7).
 *
 * Removal is a real delete (the existing feed, profile and comment queries
 * stay unchanged), but a full copy is stored in moderation_actions.snapshot
 * first: a post with its comments and likes, a comment, or old profile
 * values. A mistaken removal can therefore be restored with the same ids.
 */
import type { Pool, PoolClient } from 'pg';

export type TargetType = 'post' | 'comment' | 'user';
type Db = Pool | PoolClient;

export const TARGET_ID_PATTERN: Record<TargetType, RegExp> = {
  post: /^\d{1,12}$/,
  comment: /^\d{1,12}$/,
  user: /^[\w:.@-]{1,128}$/,
};

/** Profile pictures can be inline data; store them for restore only up to this size. */
const MAX_SNAPSHOT_IMAGE = 1_000_000;

export function isTargetType(v: unknown): v is TargetType {
  return v === 'post' || v === 'comment' || v === 'user';
}

/** Small, display-safe image reference: https URLs as-is, inline images summarised. */
export function imageRef(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https:\/\//i.test(url) && url.length <= 2048) return url;
  return '[inline image]';
}

export interface LoadedTarget {
  exists: boolean;
  ownerId: string | null;
  /** What a moderator needs to see (and what reports capture). */
  view: Record<string, unknown>;
}

/** Current state of a post, comment or profile. */
export async function loadTarget(db: Db, type: TargetType, id: string): Promise<LoadedTarget> {
  if (type === 'post') {
    const r = await db.query(
      `SELECT p.id, p.user_id, u.display_name AS author_name, p.content, p.image_url, p.post_type, p.created_at,
              (SELECT COUNT(*) FROM likes WHERE post_id = p.id)::int AS likes,
              (SELECT COUNT(*) FROM comments WHERE post_id = p.id)::int AS comments
         FROM posts p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = $1`,
      [id]
    );
    const p = r.rows[0];
    if (!p) return { exists: false, ownerId: null, view: {} };
    return { exists: true, ownerId: p.user_id, view: { ...p, image_url: imageRef(p.image_url) } };
  }
  if (type === 'comment') {
    const r = await db.query(
      `SELECT c.id, c.post_id, c.user_id, u.display_name AS author_name, c.content, c.created_at
         FROM comments c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = $1`,
      [id]
    );
    const c = r.rows[0];
    if (!c) return { exists: false, ownerId: null, view: {} };
    return { exists: true, ownerId: c.user_id, view: c };
  }
  const r = await db.query(`SELECT id, display_name, bio, avatar_url, cover_image_url FROM users WHERE id = $1`, [id]);
  const u = r.rows[0];
  if (!u) return { exists: false, ownerId: null, view: {} };
  return {
    exists: true,
    ownerId: u.id,
    view: { id: u.id, display_name: u.display_name, bio: u.bio, avatar: imageRef(u.avatar_url), cover: imageRef(u.cover_image_url) },
  };
}

/** Deletes a post (with its comments and likes) after copying everything needed to restore it. */
export async function removePost(c: PoolClient, id: string) {
  const p = (await c.query(`SELECT id, user_id, content, image_url, post_type, related_id, created_at FROM posts WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!p) return null;
  const comments = (await c.query(`SELECT id, user_id, content, created_at FROM comments WHERE post_id = $1 ORDER BY id`, [id])).rows;
  const likes = (await c.query(`SELECT user_id, created_at FROM likes WHERE post_id = $1`, [id])).rows;
  await c.query('DELETE FROM likes WHERE post_id = $1', [id]);
  await c.query('DELETE FROM comments WHERE post_id = $1', [id]);
  await c.query('DELETE FROM posts WHERE id = $1', [id]);
  return { ownerId: p.user_id as string, snapshot: { post: p, comments, likes } };
}

export async function removeComment(c: PoolClient, id: string) {
  const row = (await c.query(`SELECT id, post_id, user_id, content, created_at FROM comments WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!row) return null;
  await c.query('DELETE FROM comments WHERE id = $1', [id]);
  return { ownerId: row.user_id as string, snapshot: { comment: row } };
}

export const PROFILE_ACTIONS = {
  clear_bio: { column: 'bio', value: null },
  clear_avatar: { column: 'avatar_url', value: null },
  clear_cover: { column: 'cover_image_url', value: null },
  reset_name: { column: 'display_name', value: 'Runner' },
} as const;
export type ProfileAction = keyof typeof PROFILE_ACTIONS;

/** Clears one profile field, keeping the old value (if not huge) for restore. */
export async function changeProfile(c: PoolClient, userId: string, action: ProfileAction) {
  const { column, value } = PROFILE_ACTIONS[action];
  const row = (await c.query(`SELECT id, ${column} AS old FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
  if (!row) return null;
  if (row.old === value || (row.old === null && value === null)) return { unchanged: true as const };
  const restorable = row.old == null || String(row.old).length <= MAX_SNAPSHOT_IMAGE;
  await c.query(`UPDATE users SET ${column} = $2 WHERE id = $1`, [userId, value]);
  return { ownerId: userId, snapshot: { userId, column, old: restorable ? row.old : null, restorable } };
}

/** Undoes a removal or profile change. Returns an error message when it cannot. */
export async function restoreFromSnapshot(c: PoolClient, action: string, snapshot: any): Promise<string | null> {
  if (action === 'remove_post') {
    const p = snapshot.post;
    if ((await c.query('SELECT 1 FROM posts WHERE id = $1', [p.id])).rowCount) return 'A post with this id already exists.';
    if (!(await c.query('SELECT 1 FROM users WHERE id = $1', [p.user_id])).rowCount) return 'The author’s account no longer exists.';
    await c.query(
      `INSERT INTO posts (id, user_id, content, image_url, post_type, related_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [p.id, p.user_id, p.content, p.image_url, p.post_type, p.related_id, p.created_at]
    );
    for (const cm of snapshot.comments || []) {
      await c.query(
        `INSERT INTO comments (id, post_id, user_id, content, created_at)
         SELECT $1::int, $2::int, $3::varchar, $4::text, $5::timestamptz
          WHERE EXISTS (SELECT 1 FROM users WHERE id = $3::varchar) AND NOT EXISTS (SELECT 1 FROM comments WHERE id = $1::int)`,
        [cm.id, p.id, cm.user_id, cm.content, cm.created_at]
      );
    }
    for (const lk of snapshot.likes || []) {
      await c.query(
        `INSERT INTO likes (post_id, user_id, created_at)
         SELECT $1::int, $2::varchar, $3::timestamptz WHERE EXISTS (SELECT 1 FROM users WHERE id = $2::varchar)
            AND NOT EXISTS (SELECT 1 FROM likes WHERE post_id = $1::int AND user_id = $2::varchar)`,
        [p.id, lk.user_id, lk.created_at]
      );
    }
    return null;
  }
  if (action === 'remove_comment') {
    const cm = snapshot.comment;
    if (!(await c.query('SELECT 1 FROM posts WHERE id = $1', [cm.post_id])).rowCount) return 'The post this comment belonged to no longer exists.';
    if ((await c.query('SELECT 1 FROM comments WHERE id = $1', [cm.id])).rowCount) return 'A comment with this id already exists.';
    if (!(await c.query('SELECT 1 FROM users WHERE id = $1', [cm.user_id])).rowCount) return 'The author’s account no longer exists.';
    await c.query(`INSERT INTO comments (id, post_id, user_id, content, created_at) VALUES ($1, $2, $3, $4, $5)`, [cm.id, cm.post_id, cm.user_id, cm.content, cm.created_at]);
    return null;
  }
  if (action in PROFILE_ACTIONS) {
    if (!snapshot.restorable) return 'The previous value was too large to keep, so it cannot be restored.';
    const { column } = PROFILE_ACTIONS[action as ProfileAction];
    const r = await c.query(`UPDATE users SET ${column} = $2 WHERE id = $1`, [snapshot.userId, snapshot.old]);
    return r.rowCount ? null : 'The account no longer exists.';
  }
  return 'This action cannot be restored.';
}
