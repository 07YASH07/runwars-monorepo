-- ============================================================
-- StrideClash v6 - Admin roles, account status and audit log
-- (Phase 4 of docs/PLATFORM_ARCHITECTURE_PLAN.md)
-- ============================================================
-- Additive only and safe to re-run:
--   * users.admin_role   NULL for everyone (no role is granted here)
--   * users.status       'active' for everyone (existing rows get the default)
--   * users.status_*     who changed the status, when and why
--   * admin_audit_log    append-only record of every admin action
-- No existing row is updated or deleted. Reverse with rollback-v6-admin.sql.
--
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_role VARCHAR(20);
ALTER TABLE users ADD COLUMN IF NOT EXISTS status VARCHAR(16) NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_reason TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_changed_by VARCHAR(128);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_admin_role_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_admin_role_check
      CHECK (admin_role IS NULL OR admin_role IN ('super_admin', 'admin', 'moderator', 'support', 'analyst'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_status_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_status_check
      CHECK (status IN ('active', 'suspended', 'banned'));
  END IF;
END $$;

-- Small partial index: only admins have a role.
CREATE INDEX IF NOT EXISTS users_admin_role_idx ON users (admin_role) WHERE admin_role IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_status_idx ON users (status) WHERE status <> 'active';

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id          BIGSERIAL PRIMARY KEY,
  -- No foreign key: the record must survive if the admin or target account is deleted.
  actor_id    VARCHAR(128),
  actor_role  VARCHAR(20),
  action      VARCHAR(64)  NOT NULL,
  target_type VARCHAR(32),
  target_id   VARCHAR(128),
  reason      TEXT,
  details     JSONB        NOT NULL DEFAULT '{}'::jsonb,
  ip          VARCHAR(64),
  user_agent  VARCHAR(256),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON admin_audit_log (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS admin_audit_actor_idx   ON admin_audit_log (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_target_idx  ON admin_audit_log (target_type, target_id, created_at DESC);

-- Append-only: block UPDATE and DELETE on audit rows.
CREATE OR REPLACE FUNCTION admin_audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS admin_audit_log_no_change ON admin_audit_log;
CREATE TRIGGER admin_audit_log_no_change
  BEFORE UPDATE OR DELETE ON admin_audit_log
  FOR EACH ROW EXECUTE FUNCTION admin_audit_log_append_only();

COMMIT;

-- Verification:
--   SELECT column_name, data_type, column_default FROM information_schema.columns
--    WHERE table_name = 'users' AND column_name IN ('admin_role','status','status_reason','status_changed_at','status_changed_by');
--   SELECT COUNT(*) FROM users WHERE admin_role IS NOT NULL;   -- expected 0 until a Super Admin is granted
