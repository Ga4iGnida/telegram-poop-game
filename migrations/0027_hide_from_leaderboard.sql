ALTER TABLE game_scores ADD COLUMN hidden_from_leaderboard INTEGER NOT NULL DEFAULT 0;

UPDATE game_scores SET hidden_from_leaderboard = 1 WHERE LOWER(username) = 'sofia_z378';
