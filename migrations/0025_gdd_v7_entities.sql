-- GDD v7 additive schema: player relations, campaign progress, per-player story flags.
-- Tables are created empty on purpose; TASK 1.4/2.1 own ID namespaces and seeding.
-- ID fields are TEXT without FKs so content IDs can be defined independently.
-- Global feature flags stay in settings.features (src/game/features.ts), not here.
CREATE TABLE IF NOT EXISTS player_relations (
  user_id INTEGER NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0,
  flags TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, from_id, to_id)
);

CREATE INDEX IF NOT EXISTS idx_player_relations_to
  ON player_relations(user_id, to_id);

CREATE TABLE IF NOT EXISTS player_campaign_progress (
  user_id INTEGER NOT NULL,
  act_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL DEFAULT '',
  unlocked INTEGER NOT NULL DEFAULT 0,
  cleared INTEGER NOT NULL DEFAULT 0,
  cleared_by_hero TEXT NOT NULL DEFAULT '',
  cleared_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, act_id, chapter_id)
);

CREATE INDEX IF NOT EXISTS idx_player_campaign_progress_user
  ON player_campaign_progress(user_id);
CREATE INDEX IF NOT EXISTS idx_player_campaign_progress_act
  ON player_campaign_progress(act_id);

CREATE TABLE IF NOT EXISTS content_flags (
  user_id INTEGER NOT NULL,
  flag_id TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, flag_id)
);
