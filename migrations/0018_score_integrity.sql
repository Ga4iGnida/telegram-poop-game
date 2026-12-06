-- PHASE 5: server-verified battle ledger and score provenance.
-- Existing aggregate rows stay untouched and are treated as legacy until a
-- verified battle is accepted for that player.

CREATE TABLE IF NOT EXISTS game_battle_results (
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  battle_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  stage INTEGER NOT NULL,
  difficulty INTEGER NOT NULL,
  enemy_kind TEXT NOT NULL,
  damage INTEGER NOT NULL,
  turns INTEGER NOT NULL,
  score INTEGER NOT NULL,
  won INTEGER NOT NULL DEFAULT 0,
  final_won INTEGER NOT NULL DEFAULT 0,
  cleared_stage INTEGER NOT NULL DEFAULT 0,
  act INTEGER NOT NULL DEFAULT 1,
  endless_wave INTEGER NOT NULL DEFAULT 0,
  applied INTEGER NOT NULL DEFAULT 0,
  applied_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, run_id, battle_id),
  UNIQUE (user_id, battle_id)
);

CREATE INDEX IF NOT EXISTS idx_game_battle_results_run
  ON game_battle_results (user_id, run_id, applied);

ALTER TABLE game_scores ADD COLUMN verified_battles INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN verified_damage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN verified_score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN verified_max_stage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN verified_endless_score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN verified_endless_wave INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'legacy';

ALTER TABLE game_run_receipts ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_run_receipts ADD COLUMN server_damage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_run_receipts ADD COLUMN server_score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_run_receipts ADD COLUMN server_act1_score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_run_receipts ADD COLUMN server_act2_score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_run_receipts ADD COLUMN server_turns INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_run_receipts ADD COLUMN server_battles INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_run_receipts ADD COLUMN server_max_stage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_run_receipts ADD COLUMN server_endless_wave INTEGER NOT NULL DEFAULT 0;

-- Raid damage still has no server-side replay. New rows are marked explicitly
-- instead of being presented as verified.
ALTER TABLE raid_participants ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'legacy';
