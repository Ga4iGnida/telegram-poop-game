-- Atomic per-post reward claims: concurrent duplicate score posts with the same
-- run_id + payload cannot both pay meta rewards.
CREATE TABLE IF NOT EXISTS game_run_reward_claims (
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  claim_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, run_id, claim_key)
);

CREATE INDEX IF NOT EXISTS idx_game_run_reward_claims_created
  ON game_run_reward_claims (created_at);
