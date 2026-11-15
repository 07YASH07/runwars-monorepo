-- ============================================================
-- Rollback for migrate-v6-admin.sql
-- ============================================================
-- WARNING: this permanently removes admin roles, account statuses
-- (suspensions/bans) and the entire admin audit log. Export the audit
-- log first if it must be kept:
--   \copy admin_audit_log TO 'admin_audit_log_backup.csv' CSV HEADER
-- Deploy backend code that does not use these columns BEFORE running it.
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

DROP TRIGGER IF EXISTS admin_audit_log_no_change ON admin_audit_log;
DROP FUNCTION IF EXISTS admin_audit_log_append_only();
DROP TABLE IF EXISTS admin_audit_log;

DROP INDEX IF EXISTS users_admin_role_idx;
DROP INDEX IF EXISTS users_status_idx;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_admin_role_check;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users DROP COLUMN IF EXISTS status_changed_by;
ALTER TABLE users DROP COLUMN IF EXISTS status_changed_at;
ALTER TABLE users DROP COLUMN IF EXISTS status_reason;
ALTER TABLE users DROP COLUMN IF EXISTS status;
ALTER TABLE users DROP COLUMN IF EXISTS admin_role;

COMMIT;
