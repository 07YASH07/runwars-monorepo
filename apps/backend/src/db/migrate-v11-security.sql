-- ============================================================
-- StrideClash v11 - Session revocation and account deletion records
-- (Phase 9 of docs/PLATFORM_ARCHITECTURE_PLAN.md)
-- ============================================================
-- Additive only and safe to re-run:
--   * users.token_version        0 for everyone. Bumped by "log out
--                                everywhere", a password change or account
--                                deletion; tokens issued with a lower
--                                version stop working. Existing sessions
--                                (version 0) keep working.
--   * users.password_changed_at  NULL for everyone until they change it.
--   * account_deletion_requests  one row per completed account deletion
--                                (self-service or admin): who, when, how,
--                                what was removed. No email, name or other
--                                personal data is kept in it.
-- No existing row is updated or deleted. Reverse with rollback-v11-security.sql.
--
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_token_version_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_token_version_check CHECK (token_version >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS account_deletion_requests (
  id              BIGSERIAL PRIMARY KEY,
  -- No foreign key: the record outlives the account it describes.
  user_id         VARCHAR(128) NOT NULL,
  method          VARCHAR(16)  NOT NULL CHECK (method IN ('self_service', 'admin')),
  actor_id        VARCHAR(128),                   -- the admin, for admin deletions
  removed         JSONB        NOT NULL DEFAULT '{}'::jsonb,  -- rows removed per table
  storage_status  VARCHAR(16)  NOT NULL DEFAULT 'not_attempted'
                  CHECK (storage_status IN ('not_attempted', 'not_configured', 'completed', 'failed')),
  storage_detail  TEXT,
  requested_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  completed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS account_deletion_requests_user_idx    ON account_deletion_requests (user_id);
CREATE INDEX IF NOT EXISTS account_deletion_requests_created_idx ON account_deletion_requests (requested_at DESC, id DESC);

COMMIT;

-- Verification:
--   SELECT COUNT(*) FROM users WHERE token_version <> 0;   -- 0 right after migrating
--   SELECT COUNT(*) FROM account_deletion_requests;        -- 0 right after migrating
