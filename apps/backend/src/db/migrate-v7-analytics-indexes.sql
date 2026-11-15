-- ============================================================
-- StrideClash v7 - Indexes for admin analytics and the player portal
-- (Phase 5 of docs/PLATFORM_ARCHITECTURE_PLAN.md)
-- ============================================================
-- Indexes only: no table, column or row is changed.
--
-- Uses CREATE INDEX CONCURRENTLY so a live database keeps accepting writes
-- while each index builds. CONCURRENTLY cannot run inside a transaction, so
-- run this file statement by statement (psql runs it that way by default;
-- do NOT wrap it in BEGIN/COMMIT). Every statement is safe to re-run.
-- If a concurrent build is interrupted it leaves an INVALID index; drop it
-- with rollback-v7-analytics-indexes.sql and run this file again.
--
-- The analytics endpoints work without these indexes, only slower.
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

-- Date-range scans: activities, sign-ups, zones, comments, likes, follows.
CREATE INDEX CONCURRENTLY IF NOT EXISTS runs_created_idx        ON runs (created_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS users_created_idx       ON users (created_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS territories_claimed_idx ON territories (claimed_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS comments_created_idx    ON comments (created_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS likes_created_idx       ON likes (created_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS followers_created_idx   ON followers (created_at);

-- Per-player history in date order: player portal pages (/api/me/runs,
-- /api/me/territories, keyset on timestamp + id) and per-player rankings.
CREATE INDEX CONCURRENTLY IF NOT EXISTS runs_user_created_idx          ON runs (user_id, created_at DESC, id DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS territories_owner_claimed_idx  ON territories (owner_id, claimed_at DESC, id DESC);

-- Verification:
--   SELECT indexname, indexdef FROM pg_indexes WHERE indexname LIKE '%_created_idx' OR indexname LIKE '%_claimed_idx';
--   SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE NOT i.indisvalid;  -- expect no rows
