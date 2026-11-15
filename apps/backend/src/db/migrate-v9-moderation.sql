-- ============================================================
-- StrideClash v9 - Reports and content moderation
-- (Phase 7 of docs/PLATFORM_ARCHITECTURE_PLAN.md)
-- ============================================================
-- Additive only and safe to re-run: two new tables, no change to any
-- existing table or row. Reverse with rollback-v9-moderation.sql.
--
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

-- ── Player reports ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS reports (
  id               BIGSERIAL PRIMARY KEY,
  -- No foreign keys: reports and their evidence must survive deletions.
  reporter_id      VARCHAR(128) NOT NULL,
  target_type      VARCHAR(16)  NOT NULL CHECK (target_type IN ('post', 'comment', 'user')),
  target_id        VARCHAR(128) NOT NULL,
  target_owner_id  VARCHAR(128),
  reason           VARCHAR(24)  NOT NULL
                   CHECK (reason IN ('spam', 'harassment', 'hate', 'sexual', 'violence', 'cheating', 'impersonation', 'privacy', 'other')),
  details          TEXT,
  -- What the reporter saw, captured when the report was made.
  content_snapshot JSONB        NOT NULL DEFAULT '{}'::jsonb,
  status           VARCHAR(16)  NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'actioned', 'dismissed')),
  resolved_by      VARCHAR(128),
  resolved_at      TIMESTAMPTZ,
  action_id        BIGINT,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- One open report per reporter per item.
CREATE UNIQUE INDEX IF NOT EXISTS reports_one_open_per_reporter
  ON reports (reporter_id, target_type, target_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS reports_open_target_idx ON reports (target_type, target_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS reports_target_idx      ON reports (target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reports_reporter_idx    ON reports (reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reports_owner_idx       ON reports (target_owner_id, created_at DESC);

-- ── Moderation actions (append-only) ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS moderation_actions (
  id               BIGSERIAL PRIMARY KEY,
  actor_id         VARCHAR(128) NOT NULL,
  actor_role       VARCHAR(20),
  action           VARCHAR(24)  NOT NULL
                   CHECK (action IN ('remove_post', 'remove_comment', 'clear_bio', 'clear_avatar', 'clear_cover',
                                     'reset_name', 'dismiss', 'restore')),
  target_type      VARCHAR(16)  NOT NULL CHECK (target_type IN ('post', 'comment', 'user')),
  target_id        VARCHAR(128) NOT NULL,
  target_owner_id  VARCHAR(128),
  reason           TEXT         NOT NULL,
  -- Everything needed to undo the action (removed post with comments and likes, old profile values).
  snapshot         JSONB        NOT NULL DEFAULT '{}'::jsonb,
  report_ids       BIGINT[]     NOT NULL DEFAULT '{}',
  restores_action_id BIGINT,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS moderation_actions_created_idx ON moderation_actions (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS moderation_actions_owner_idx   ON moderation_actions (target_owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS moderation_actions_target_idx  ON moderation_actions (target_type, target_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS moderation_actions_one_restore ON moderation_actions (restores_action_id) WHERE restores_action_id IS NOT NULL;

CREATE OR REPLACE FUNCTION moderation_actions_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'moderation_actions is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS moderation_actions_no_change ON moderation_actions;
CREATE TRIGGER moderation_actions_no_change
  BEFORE UPDATE OR DELETE ON moderation_actions
  FOR EACH ROW EXECUTE FUNCTION moderation_actions_append_only();

COMMIT;
