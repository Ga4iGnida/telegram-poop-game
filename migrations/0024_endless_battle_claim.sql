-- One canonical active battle per Endless node. The claim is a DB-level CAS:
-- a second battle id loses even if two requests pass the TypeScript check.
ALTER TABLE game_endless_runs ADD COLUMN active_battle_claimed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_endless_runs_active_battle
  ON game_endless_runs(user_id, run_id, active_battle_id);
