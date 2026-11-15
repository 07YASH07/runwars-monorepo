-- ============================================================
-- Rollback for migrate-v9-moderation.sql
-- ============================================================
-- WARNING: permanently deletes all player reports and the moderation
-- history, including the copies needed to restore removed content.
-- Export first if needed:
--   \copy reports TO 'reports_backup.csv' CSV HEADER
--   \copy moderation_actions TO 'moderation_actions_backup.csv' CSV HEADER
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

DROP TRIGGER IF EXISTS moderation_actions_no_change ON moderation_actions;
DROP FUNCTION IF EXISTS moderation_actions_append_only();
DROP TABLE IF EXISTS moderation_actions;
DROP TABLE IF EXISTS reports;

COMMIT;
