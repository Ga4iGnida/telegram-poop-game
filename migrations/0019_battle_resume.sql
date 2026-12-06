-- PHASE 6: durable server-authoritative battle state and resume metadata.
-- Existing rows stay valid; new fields are filled by the action API.
ALTER TABLE game_battles ADD COLUMN wave INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_battles ADD COLUMN endless_wave INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_battles ADD COLUMN enemy_kind TEXT NOT NULL DEFAULT '';
ALTER TABLE game_battles ADD COLUMN encounter_id TEXT NOT NULL DEFAULT '';
ALTER TABLE game_battles ADD COLUMN protocol_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_battles ADD COLUMN simulator_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_battles ADD COLUMN config_tag TEXT NOT NULL DEFAULT '';
ALTER TABLE game_battles ADD COLUMN rng_counter INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_battles ADD COLUMN finished_at TEXT NOT NULL DEFAULT '';

ALTER TABLE game_battle_actions ADD COLUMN expected_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_battle_actions ADD COLUMN snapshot_json TEXT NOT NULL DEFAULT '';
ALTER TABLE game_battle_actions ADD COLUMN status TEXT NOT NULL DEFAULT '';
ALTER TABLE game_battle_actions ADD COLUMN winner TEXT NOT NULL DEFAULT '';
ALTER TABLE game_battle_actions ADD COLUMN damage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_battle_actions ADD COLUMN turns INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_game_battles_run
  ON game_battles (user_id, run_id, status);
