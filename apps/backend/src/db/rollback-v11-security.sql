-- ============================================================
-- Rollback for migrate-v11-security.sql
-- ============================================================
-- WARNING: drops the account deletion records, and resets every session
-- version: tokens revoked by "log out everywhere" or a password change
-- become valid again until they expire (30 days for the app, 12 hours for
-- the website). Export first if needed:
--   \copy account_deletion_requests TO 'account_deletion_requests.csv' CSV HEADER
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

DROP TABLE IF EXISTS account_deletion_requests;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_token_version_check;
ALTER TABLE users DROP COLUMN IF EXISTS password_changed_at;
ALTER TABLE users DROP COLUMN IF EXISTS token_version;

COMMIT;
