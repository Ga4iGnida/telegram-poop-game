export type AnyObj = Record<string, any>;

export interface PlayerMeta {
  user_id: number;
  xp: number;
  level: number;
  xp_next: number;
  tugriki: number;
  tugriki_paid: number;
  unlocked_heroes: string[];
  story_cleared_tanya: boolean;
  active_hero: string;
  active_allies: string[];
  selected_cosmetics: Record<string, string>;
  owned_cosmetics: string[];
  stats: Record<string, any>;
  ascendancy_points_bonus: number;
  updated_at?: string;
}

export interface GameStats {
  user_id: number;
  username: string;
  display_name: string;
  best_score: number;
  max_stage: number;
  wins_count: number;
  best_turns: number | null;
  total_runs: number;
  total_damage: number;
  endless_best_score: number;
  endless_best_wave: number;
  act1_best_score: number;
  act1_best_difficulty: number;
  act1_max_stage: number;
  act2_best_score: number;
  act2_best_difficulty: number;
  act2_max_stage: number;
  leaderboard_score: number;
  /** Server-verified counters; absent on legacy rows from older clients. */
  verified_battles?: number;
  verified_damage?: number;
  verified_score?: number;
  verified_max_stage?: number;
  verified_endless_score?: number;
  verified_endless_wave?: number;
  verification_status?: "legacy" | "mixed" | "verified";
}

export interface RaidEvent {
  event_id: string;
  active: boolean;
  title: string;
  boss_name: string;
  max_hp: number;
  current_hp: number;
  status: string;
  hall_of_fame: AnyObj[];
  solo_config: AnyObj;
}

export interface RaidParticipant {
  [key: string]: any;
  event_id: string;
  user_id: number;
  username: string;
  display_name: string;
  best_run_damage: number;
  total_damage: number;
  runs_count: number;
  kents_killed: number;
  unlocked_pct: number;
  kent_order: number[];
  raid_state: AnyObj;
  last_run_id?: string;
  last_run_credited?: number;
}

export interface RaidLeaderboardRow extends RaidParticipant {
  rank: number;
  ranked?: boolean;
  ranking_status?: string;
}
