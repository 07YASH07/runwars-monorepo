-- ============================================================
-- StrideClash v8 - Activity verification, zone history, battles
-- (Phase 6 of docs/PLATFORM_ARCHITECTURE_PLAN.md)
-- ============================================================
-- Additive only and safe to re-run. No existing row is updated:
--   * runs: verification_status stays NULL ("not checked") for existing
--     activities; new activities are checked by the server.
--   * territories: run_id and bounding-box columns stay NULL for existing
--     zones; the server computes bounds on the fly when they are missing.
--   * battles, territory_captures: new, empty tables.
-- Reverse with rollback-v8-gameplay.sql.
--
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

-- ── Activities: server-side verification and admin review ─────────────────
ALTER TABLE runs ADD COLUMN IF NOT EXISTS verification_status VARCHAR(16);
ALTER TABLE runs ADD COLUMN IF NOT EXISTS flags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS duration_s INTEGER;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS avg_speed_kmh REAL;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS max_speed_kmh REAL;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR(128);
ALTER TABLE runs ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS review_note TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'runs_verification_status_check') THEN
    ALTER TABLE runs ADD CONSTRAINT runs_verification_status_check
      CHECK (verification_status IS NULL OR verification_status IN ('verified', 'unverified', 'flagged', 'rejected'));
  END IF;
END $$;

-- Review queue: only flagged / unverified activities are indexed.
CREATE INDEX IF NOT EXISTS runs_review_queue_idx ON runs (verification_status, created_at DESC, id DESC)
  WHERE verification_status IN ('flagged', 'unverified');

-- ── Zones: link to the claiming activity + bounds for map viewports ───────
ALTER TABLE territories ADD COLUMN IF NOT EXISTS run_id INTEGER;
ALTER TABLE territories ADD COLUMN IF NOT EXISTS min_lat DOUBLE PRECISION;
ALTER TABLE territories ADD COLUMN IF NOT EXISTS max_lat DOUBLE PRECISION;
ALTER TABLE territories ADD COLUMN IF NOT EXISTS min_lng DOUBLE PRECISION;
ALTER TABLE territories ADD COLUMN IF NOT EXISTS max_lng DOUBLE PRECISION;

CREATE INDEX IF NOT EXISTS territories_run_idx ON territories (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS territories_bbox_idx ON territories (min_lat, max_lat, min_lng, max_lng) WHERE min_lat IS NOT NULL;

-- ── Battles: every conflict, with the inputs that decided it ──────────────
CREATE TABLE IF NOT EXISTS battles (
  id                     BIGSERIAL PRIMARY KEY,
  -- No foreign keys: the record must survive account or zone deletion.
  attacker_id            VARCHAR(128) NOT NULL,
  defender_id            VARCHAR(128) NOT NULL,
  winner_id              VARCHAR(128) NOT NULL,
  loser_id               VARCHAR(128) NOT NULL,
  outcome                VARCHAR(16)  NOT NULL CHECK (outcome IN ('attacker_won', 'defender_held')),
  rule                   VARCHAR(48)  NOT NULL,          -- e.g. 'lifetime_distance_v1'
  attacker_value         DOUBLE PRECISION NOT NULL,      -- input compared by the rule
  defender_value         DOUBLE PRECISION NOT NULL,
  attacker_run_id        INTEGER,
  attacker_territory_id  VARCHAR(64),                    -- the zone the attacker tried to claim
  defender_territory_id  VARCHAR(64),                    -- the zone that was contested
  -- Snapshots of both zones (outline, area, colour, activity) so an admin can reverse the result.
  attacker_zone          JSONB NOT NULL DEFAULT '{}'::jsonb,
  defender_zone          JSONB NOT NULL DEFAULT '{}'::jsonb,
  dispute_status         VARCHAR(16)  NOT NULL DEFAULT 'none'
                         CHECK (dispute_status IN ('none', 'open', 'upheld', 'overturned')),
  dispute_reason         TEXT,
  disputed_at            TIMESTAMPTZ,
  resolved_by            VARCHAR(128),
  resolved_at            TIMESTAMPTZ,
  resolution_note        TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS battles_created_idx  ON battles (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS battles_attacker_idx ON battles (attacker_id, created_at DESC);
CREATE INDEX IF NOT EXISTS battles_defender_idx ON battles (defender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS battles_disputes_idx ON battles (dispute_status, disputed_at) WHERE dispute_status <> 'none';

-- ── Zone history ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS territory_captures (
  id                 BIGSERIAL PRIMARY KEY,
  territory_id       VARCHAR(64)  NOT NULL,
  event              VARCHAR(24)  NOT NULL
                     CHECK (event IN ('claimed', 'lost_in_battle', 'removed_by_admin', 'restored_by_admin')),
  owner_id           VARCHAR(128),
  battle_id          BIGINT,
  run_id             INTEGER,
  actor_id           VARCHAR(128),            -- admin, for admin events
  area_square_meters DOUBLE PRECISION,
  activity_type      VARCHAR(20),
  created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS territory_captures_territory_idx ON territory_captures (territory_id, created_at DESC);
CREATE INDEX IF NOT EXISTS territory_captures_owner_idx     ON territory_captures (owner_id, created_at DESC);

COMMIT;

-- Verification:
--   SELECT COUNT(*) FROM runs WHERE verification_status IS NOT NULL;   -- 0 right after migrating
--   SELECT COUNT(*) FROM battles;                                      -- 0 right after migrating
