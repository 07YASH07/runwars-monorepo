-- ============================================================
-- Rollback for migrate-v7-analytics-indexes.sql
-- ============================================================
-- Drops only the indexes added by v7. No data is affected; queries get slower.
-- Run statement by statement (DROP INDEX CONCURRENTLY cannot run in a transaction).
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

DROP INDEX CONCURRENTLY IF EXISTS runs_created_idx;
DROP INDEX CONCURRENTLY IF EXISTS users_created_idx;
DROP INDEX CONCURRENTLY IF EXISTS territories_claimed_idx;
DROP INDEX CONCURRENTLY IF EXISTS comments_created_idx;
DROP INDEX CONCURRENTLY IF EXISTS likes_created_idx;
DROP INDEX CONCURRENTLY IF EXISTS followers_created_idx;
DROP INDEX CONCURRENTLY IF EXISTS runs_user_created_idx;
DROP INDEX CONCURRENTLY IF EXISTS territories_owner_claimed_idx;
