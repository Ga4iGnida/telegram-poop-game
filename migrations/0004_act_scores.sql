-- Per-act story leaderboard: the board ranks by Act I best + Act II best,
-- while best_score keeps the legacy max-run value for compatibility.
ALTER TABLE game_scores ADD COLUMN act1_best_score INTEGER DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN act1_best_difficulty INTEGER DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN act1_max_stage INTEGER DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN act2_best_score INTEGER DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN act2_best_difficulty INTEGER DEFAULT 0;
ALTER TABLE game_scores ADD COLUMN act2_max_stage INTEGER DEFAULT 0;

-- Legacy rows only ever had one score: treat it as Act I so they stay on the board.
UPDATE game_scores
SET act1_best_score = best_score
WHERE COALESCE(act1_best_score, 0) = 0
  AND COALESCE(act2_best_score, 0) = 0
  AND best_score > 0;

-- Expression index for the board sort: Act I + Act II best (legacy best_score counts
-- as Act I). Keep the expression in sync with LB_SCORE_SQL in src/db/scores.ts.
CREATE INDEX IF NOT EXISTS idx_game_scores_act_rank
  ON game_scores (
    (CASE
      WHEN COALESCE(act1_best_score, 0) = 0 AND COALESCE(act2_best_score, 0) = 0 AND best_score > 0 THEN best_score
      ELSE COALESCE(act1_best_score, 0) + COALESCE(act2_best_score, 0) END) DESC,
    wins_count DESC,
    best_turns ASC,
    max_stage DESC,
    user_id ASC
  );
