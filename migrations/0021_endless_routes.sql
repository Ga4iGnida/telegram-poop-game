-- Server-owned Endless route and node ledger.
CREATE TABLE IF NOT EXISTS game_endless_runs (
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  hero TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  cycle INTEGER NOT NULL DEFAULT 1,
  node_index INTEGER NOT NULL DEFAULT 0,
  node_status TEXT NOT NULL DEFAULT 'offers',
  current_kind TEXT,
  current_node_json TEXT,
  offers_json TEXT,
  mutator_id TEXT,
  tokens INTEGER NOT NULL DEFAULT 0,
  hero_hp INTEGER NOT NULL DEFAULT 1,
  hero_max_hp INTEGER NOT NULL DEFAULT 1,
  buffs_json TEXT NOT NULL DEFAULT '{}',
  rng_seed TEXT NOT NULL,
  rng_counter INTEGER NOT NULL DEFAULT 0,
  state_version INTEGER NOT NULL DEFAULT 0,
  active_battle_id TEXT,
  best_node INTEGER NOT NULL DEFAULT 0,
  completed_nodes INTEGER NOT NULL DEFAULT 0,
  battle_wins INTEGER NOT NULL DEFAULT 0,
  total_damage INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  PRIMARY KEY (user_id, run_id)
);

CREATE TABLE IF NOT EXISTS game_endless_nodes (
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  node_index INTEGER NOT NULL,
  cycle INTEGER NOT NULL,
  kind TEXT NOT NULL,
  encounter_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json TEXT,
  transition_id TEXT,
  battle_id TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, run_id, node_index)
);

CREATE TABLE IF NOT EXISTS game_endless_events (
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, run_id, event_id)
);

ALTER TABLE game_battles ADD COLUMN endless_node INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_battles ADD COLUMN endless_cycle INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_endless_runs_user_status
  ON game_endless_runs(user_id, status, updated_at);
CREATE INDEX IF NOT EXISTS idx_endless_nodes_run
  ON game_endless_nodes(user_id, run_id, node_index);
