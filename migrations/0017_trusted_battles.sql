-- PHASE 4: server-authoritative battle sessions and secret RNG state.
-- The RNG seed lives only in D1; it is never part of a signed client ticket.
ALTER TABLE combat_tickets ADD COLUMN rng_seed TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS game_battles (
  user_id INTEGER NOT NULL,
  battle_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  stage INTEGER NOT NULL,
  difficulty INTEGER NOT NULL,
  hero TEXT NOT NULL,
  setup_json TEXT NOT NULL,
  rng_seed TEXT NOT NULL,
  state_version INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  winner TEXT NOT NULL DEFAULT '',
  damage INTEGER NOT NULL DEFAULT 0,
  turns INTEGER NOT NULL DEFAULT 0,
  snapshot_json TEXT NOT NULL DEFAULT '',
  result_json TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, battle_id)
);

CREATE INDEX IF NOT EXISTS idx_game_battles_active
  ON game_battles (user_id, status, updated_at);

CREATE TABLE IF NOT EXISTS game_battle_actions (
  user_id INTEGER NOT NULL,
  battle_id TEXT NOT NULL,
  action_id TEXT NOT NULL,
  state_version INTEGER NOT NULL,
  action_json TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  rolls_json TEXT NOT NULL DEFAULT '[]',
  result_json TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, battle_id, action_id),
  UNIQUE (user_id, battle_id, state_version)
);

CREATE INDEX IF NOT EXISTS idx_game_battle_actions_order
  ON game_battle_actions (user_id, battle_id, state_version);
