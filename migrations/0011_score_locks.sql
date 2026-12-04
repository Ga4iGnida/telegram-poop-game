-- Serialize reward calculation for one run. Two parallel score posts can read
-- the same run watermark and both compute a positive damage delta; this lock
-- lets only the first one pay. Stale locks expire so a crashed isolate cannot
-- block a retry forever.
CREATE TABLE IF NOT EXISTS game_run_locks (
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, run_id)
);
