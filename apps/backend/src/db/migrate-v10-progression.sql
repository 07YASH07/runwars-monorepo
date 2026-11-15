-- ============================================================
-- StrideClash v10 - XP, levels, seasons, achievements, notifications
-- (Phase 8 of docs/PLATFORM_ARCHITECTURE_PLAN.md)
-- ============================================================
-- Additive only and safe to re-run: new tables and a seeded achievement
-- catalogue. No existing table or row is changed. No XP is granted for past
-- activities here (see apps/backend/scripts/backfill-xp.js, owner approval).
-- Reverse with rollback-v10-progression.sql.
--
-- NEVER run against production without the owner's explicit approval.
-- ============================================================

BEGIN;

-- ── XP ledger ─────────────────────────────────────────────────────────────
-- Every XP change is a row; corrections are reversal rows, never edits.
CREATE TABLE IF NOT EXISTS xp_events (
  id                BIGSERIAL PRIMARY KEY,
  user_id           VARCHAR(128) NOT NULL,
  kind              VARCHAR(24)  NOT NULL
                    CHECK (kind IN ('activity', 'zone_claimed', 'battle_won', 'achievement', 'backfill', 'reversal')),
  amount            INTEGER      NOT NULL,
  source_type       VARCHAR(16)  NOT NULL,     -- run | territory | battle | achievement | backfill
  source_id         VARCHAR(128) NOT NULL,
  reverses_event_id BIGINT,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
-- Each source awards XP once; each award can be reversed once.
CREATE UNIQUE INDEX IF NOT EXISTS xp_events_once ON xp_events (user_id, kind, source_type, source_id) WHERE reverses_event_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS xp_events_reversal_once ON xp_events (reverses_event_id) WHERE reverses_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS xp_events_user_idx ON xp_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS xp_events_created_idx ON xp_events (created_at);

-- ── Seasons ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seasons (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(80)  NOT NULL,
  starts_at     TIMESTAMPTZ  NOT NULL,
  ends_at       TIMESTAMPTZ  NOT NULL,
  created_by    VARCHAR(128),
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  finalized_at  TIMESTAMPTZ,
  finalized_by  VARCHAR(128),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS seasons_window_idx ON seasons (starts_at, ends_at);

-- Final results, written once when a season is finalised.
CREATE TABLE IF NOT EXISTS season_standings (
  season_id        INTEGER      NOT NULL,
  user_id          VARCHAR(128) NOT NULL,
  rank             INTEGER      NOT NULL,
  xp               INTEGER      NOT NULL DEFAULT 0,
  distance_meters  DOUBLE PRECISION NOT NULL DEFAULT 0,
  activities       INTEGER      NOT NULL DEFAULT 0,
  zones            INTEGER      NOT NULL DEFAULT 0,
  PRIMARY KEY (season_id, user_id)
);
CREATE INDEX IF NOT EXISTS season_standings_rank_idx ON season_standings (season_id, rank);

-- ── Achievements ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS achievements (
  code        VARCHAR(40)  PRIMARY KEY,
  title       VARCHAR(60)  NOT NULL,
  description VARCHAR(200) NOT NULL,
  icon        VARCHAR(16)  NOT NULL,
  category    VARCHAR(20)  NOT NULL,
  metric      VARCHAR(20)  NOT NULL
              CHECK (metric IN ('activities', 'total_km', 'longest_km', 'zones_held', 'posts', 'followers', 'battles_won', 'streak_days', 'level')),
  threshold   DOUBLE PRECISION NOT NULL,
  xp_reward   INTEGER      NOT NULL DEFAULT 0,
  sort_order  INTEGER      NOT NULL DEFAULT 0,
  active      BOOLEAN      NOT NULL DEFAULT TRUE
);

-- The first nine keep the ids the app already shows.
INSERT INTO achievements (code, title, description, icon, category, metric, threshold, xp_reward, sort_order) VALUES
  ('first_run',     'First Steps',        'Complete your first activity',          '👟', 'activity',  'activities',  1,   20,  10),
  ('runs_10',       'Regular',            'Complete 10 activities',                '🔟', 'activity',  'activities',  10,  50,  20),
  ('runs_50',       'Dedicated',          'Complete 50 activities',                '🏅', 'activity',  'activities',  50,  150, 30),
  ('km_10',         '10K Club',           'Cover 10 km in total',                  '🛣️', 'distance',  'total_km',    10,  50,  40),
  ('km_100',        'Centurion',          'Cover 100 km in total',                 '🏔️', 'distance',  'total_km',    100, 200, 50),
  ('km_500',        'Ultra',              'Cover 500 km in total',                 '🌍', 'distance',  'total_km',    500, 500, 60),
  ('long_5k',       'Long Haul',          'Cover 5 km in a single activity',       '🔥', 'distance',  'longest_km',  5,   50,  70),
  ('long_21k',      'Half Marathoner',    'Cover 21.1 km in a single activity',    '🏃', 'distance',  'longest_km',  21.1, 300, 80),
  ('first_zone',    'Flag Planter',       'Hold your first territory',             '🚩', 'territory', 'zones_held',  1,   20,  90),
  ('zones_10',      'Warlord',            'Hold 10 territories at once',           '🏰', 'territory', 'zones_held',  10,  150, 100),
  ('battle_won_1',  'First Victory',      'Win a zone battle',                     '⚔️', 'territory', 'battles_won', 1,   50,  110),
  ('battle_won_10', 'Conqueror',          'Win 10 zone battles',                   '👑', 'territory', 'battles_won', 10,  200, 120),
  ('streak_7',      'On a Roll',          'Be active 7 days in a row',             '📅', 'habit',     'streak_days', 7,   100, 130),
  ('streak_30',     'Unstoppable',        'Be active 30 days in a row',            '💪', 'habit',     'streak_days', 30,  400, 140),
  ('first_post',    'Voice of the Arena', 'Publish your first post',               '📣', 'community', 'posts',       1,   10,  150),
  ('followers_10',  'Rising Star',        'Reach 10 followers',                    '⭐', 'community', 'followers',   10,  100, 160),
  ('level_5',       'Contender',          'Reach level 5',                         '🥉', 'level',     'level',       5,   0,   170),
  ('level_10',      'Champion',           'Reach level 10',                        '🥇', 'level',     'level',       10,  0,   180)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS user_achievements (
  user_id     VARCHAR(128) NOT NULL,
  code        VARCHAR(40)  NOT NULL,
  unlocked_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, code)
);

-- ── In-app notifications ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id          BIGSERIAL PRIMARY KEY,
  user_id     VARCHAR(128) NOT NULL,
  kind        VARCHAR(24)  NOT NULL,
  title       VARCHAR(120) NOT NULL,
  body        VARCHAR(500) NOT NULL,
  link        VARCHAR(200),
  data        JSONB        NOT NULL DEFAULT '{}'::jsonb,
  campaign_id INTEGER,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

-- ── Push campaigns (history) ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS push_campaigns (
  id           SERIAL PRIMARY KEY,
  created_by   VARCHAR(128) NOT NULL,
  title        VARCHAR(120) NOT NULL,
  body         VARCHAR(500) NOT NULL,
  link         VARCHAR(200),
  audience     JSONB        NOT NULL,
  recipients   INTEGER      NOT NULL DEFAULT 0,
  push_targets INTEGER      NOT NULL DEFAULT 0,
  push_sent    INTEGER      NOT NULL DEFAULT 0,
  push_failed  INTEGER      NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMIT;
