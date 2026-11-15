-- ============================================================
-- Rollback for migrate-v10-progression.sql
-- ============================================================
-- WARNING: permanently deletes all XP, unlocked achievements, seasons and
-- final standings, in-app notifications and campaign history.
-- Export first if needed (\copy <table> TO '<file>.csv' CSV HEADER).
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

DROP TABLE IF EXISTS push_campaigns;
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS user_achievements;
DROP TABLE IF EXISTS achievements;
DROP TABLE IF EXISTS season_standings;
DROP TABLE IF EXISTS seasons;
DROP TABLE IF EXISTS xp_events;

COMMIT;
