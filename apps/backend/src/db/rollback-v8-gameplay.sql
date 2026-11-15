-- ============================================================
-- Rollback for migrate-v8-gameplay.sql
-- ============================================================
-- WARNING: permanently removes battle history, disputes, zone history,
-- activity verification results and admin reviews. Export first if needed:
--   \copy battles TO 'battles_backup.csv' CSV HEADER
--   \copy territory_captures TO 'territory_captures_backup.csv' CSV HEADER
-- Deploy backend code that does not need these columns BEFORE running it
-- (the Phase 6 code detects their absence and falls back automatically).
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

DROP TABLE IF EXISTS territory_captures;
DROP TABLE IF EXISTS battles;

DROP INDEX IF EXISTS territories_bbox_idx;
DROP INDEX IF EXISTS territories_run_idx;
ALTER TABLE territories DROP COLUMN IF EXISTS max_lng;
ALTER TABLE territories DROP COLUMN IF EXISTS min_lng;
ALTER TABLE territories DROP COLUMN IF EXISTS max_lat;
ALTER TABLE territories DROP COLUMN IF EXISTS min_lat;
ALTER TABLE territories DROP COLUMN IF EXISTS run_id;

DROP INDEX IF EXISTS runs_review_queue_idx;
ALTER TABLE runs DROP CONSTRAINT IF EXISTS runs_verification_status_check;
ALTER TABLE runs DROP COLUMN IF EXISTS review_note;
ALTER TABLE runs DROP COLUMN IF EXISTS reviewed_at;
ALTER TABLE runs DROP COLUMN IF EXISTS reviewed_by;
ALTER TABLE runs DROP COLUMN IF EXISTS max_speed_kmh;
ALTER TABLE runs DROP COLUMN IF EXISTS avg_speed_kmh;
ALTER TABLE runs DROP COLUMN IF EXISTS duration_s;
ALTER TABLE runs DROP COLUMN IF EXISTS flags;
ALTER TABLE runs DROP COLUMN IF EXISTS verification_status;

COMMIT;
