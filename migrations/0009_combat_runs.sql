-- Shadow re-simulation of optional client battle transcripts. Rewards never
-- read this table yet; it exists to calibrate the server reducer first.
CREATE TABLE IF NOT EXISTS combat_runs (
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  battle_id TEXT NOT NULL,
  verdict TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  protocol INTEGER NOT NULL DEFAULT 1,
  sim_version INTEGER NOT NULL DEFAULT 1,
  seed INTEGER NOT NULL DEFAULT 0,
  cfg_tag TEXT NOT NULL DEFAULT '',
  claimed_json TEXT NOT NULL DEFAULT '',
  sim_json TEXT NOT NULL DEFAULT '',
  actions_json TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, run_id, battle_id)
);

CREATE INDEX IF NOT EXISTS idx_combat_runs_verdict_created
  ON combat_runs (verdict, created_at);
