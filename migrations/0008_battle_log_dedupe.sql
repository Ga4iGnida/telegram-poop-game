-- One battle log per (user, run, battle damage): duplicate or replayed posts
-- previously appended unbounded rows. Keep the first audit row, then enforce it.
DELETE FROM game_battle_logs
WHERE id NOT IN (
  SELECT MIN(id)
  FROM game_battle_logs
  GROUP BY user_id, run_id, battle_damage
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_game_battle_logs_unique
  ON game_battle_logs (user_id, run_id, battle_damage);
