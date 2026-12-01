-- A run can post progress after every battle and once more on the final win.
-- Track whether the win was already credited so retries cannot inflate wins_count.
ALTER TABLE game_run_receipts ADD COLUMN won INTEGER NOT NULL DEFAULT 0;
