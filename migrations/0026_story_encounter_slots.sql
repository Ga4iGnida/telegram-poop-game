ALTER TABLE game_battle_results ADD COLUMN encounter_key TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_game_battle_results_slot
  ON game_battle_results (user_id, run_id, encounter_key)
  WHERE encounter_key != '';
