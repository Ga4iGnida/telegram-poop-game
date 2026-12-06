-- Canonical Endless combat state: card/ally cooldowns, hero rage and pending
-- trader effects. The server never trusts these values from the client.
ALTER TABLE game_endless_runs ADD COLUMN combat_state_json TEXT NOT NULL DEFAULT '{}';
