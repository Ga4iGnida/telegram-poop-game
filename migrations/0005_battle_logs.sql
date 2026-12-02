-- Compact per-battle audit log. This is deliberately small: one row per accepted
-- score post, with a client-reported turn log for later moderation/analysis.
CREATE TABLE IF NOT EXISTS game_battle_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  stage INTEGER NOT NULL,
  battle_damage INTEGER NOT NULL DEFAULT 0,
  log_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_game_battle_logs_user_created
  ON game_battle_logs (user_id, created_at);
