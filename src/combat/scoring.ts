import { baseGameConfig } from "../game/config";
import { finalCampaignStage } from "../game/campaign";
import type { CombatResult, CombatSetup } from "./sim";
import type { TrustedEncounter } from "./trust";

type AnyObj = Record<string, any>;

export interface VerifiedBattleScore {
  score: number;
  damage: number;
  turns: number;
  hero_hp: number;
  /** True only when the simulator says the hero won. Never taken from the client. */
  won: boolean;
}

function stageConfig(stage: number): AnyObj | null {
  const config = baseGameConfig() as AnyObj;
  const bosses = Array.isArray(config.bosses) ? config.bosses : [];
  return bosses.find((boss: AnyObj) => Number(boss.stage) === stage) || bosses[stage - 1] || null;
}

/**
 * Story score mirrors the client formula exactly:
 *   enemy score_reward + speed bonus + surviving hero HP
 * (creep HP is halved). The final victory adds the same 500-point bonus as
 * finishRun. Hardmode multiplication is applied once to the run total by the
 * score route, exactly as before.
 */
function storyBattleScore(
  stage: number,
  encounter: TrustedEncounter,
  setup: CombatSetup,
  result: CombatResult,
): number {
  const boss = stageConfig(stage);
  if (!boss) return 0;
  const creeps = Array.isArray(boss.creeps) ? boss.creeps : [];
  const bossId = String(setup.boss?.id || "");
  let reward = 0;
  if (encounter.kind === "boss") {
    reward = Number(boss.score_reward) || 0;
  } else if (encounter.kind === "creep") {
    const creep = creeps.find((row: AnyObj) => String(row.id) === bossId);
    reward = Number(creep?.score_reward) || 0;
  } else if (encounter.kind === "elite") {
    const template = creeps[1] || creeps[0];
    reward = Math.round((Number(template?.score_reward) || 80) * 1.4);
  }
  const turns = Math.max(0, Number(result.turns) || 0) + 1;
  const speedBonus = Math.max(15, 160 - turns * 15);
  const heroHp = Math.max(0, Number(result.hero_hp) || 0);
  const hpBonus = encounter.kind === "creep" ? Math.floor(heroHp / 2) : heroHp;
  const finalBonus = stage >= (finalCampaignStage() || 12) && encounter.kind === "boss" && result.winner === "hero"
    ? Math.round(500 * Math.max(0, Number((baseGameConfig() as AnyObj).multipliers?.score ?? 1)))
    : 0;
  return Math.max(0, Math.round(reward + speedBonus + hpBonus + finalBonus));
}

function endlessBaseReward(bossId: string): number {
  const config = baseGameConfig() as AnyObj;
  const bosses = [
    ...(Array.isArray(config.bosses) ? config.bosses : []),
    ...(Array.isArray(config.extra_bosses) ? config.extra_bosses : []),
  ];
  for (const boss of bosses) {
    if (String(boss.id) === bossId) return Number(boss.score_reward) || 0;
    const creeps = Array.isArray(boss.creeps) ? boss.creeps : [];
    const creep = creeps.find((row: AnyObj) => String(row.id) === bossId);
    if (creep) return Number(creep.score_reward) || 0;
  }
  return 0;
}

/**
 * Endless mirrors the client formula without accepting any client score:
 *   scaled enemy score_reward + speed bonus + surviving HP
 * The cycle is derived from the server-stored wave, and the base reward comes
 * from config, not from the posted setup. This keeps the existing leaderboard
 * scale instead of switching to a new "score = damage" scale.
 */
function endlessBattleScore(
  endlessWave: number,
  setup: CombatSetup,
  result: CombatResult,
): number {
  const wave = Math.max(1, Math.min(9999, Math.trunc(Number(endlessWave) || 1)));
  const cycle = Math.floor((wave - 1) / 5) + 1;
  const base = endlessBaseReward(String(setup.boss?.id || ""));
  const reward = Math.round((base || 60) * (1 + (cycle - 1) * 0.25));
  const turns = Math.max(1, Math.trunc(Number(result.turns) || 0) + 1);
  const speedBonus = Math.max(15, 160 - turns * 15);
  const heroHp = Math.max(0, Math.trunc(Number(result.hero_hp) || 0));
  const hpBonus = setup.boss?.is_creep ? Math.floor(heroHp / 2) : heroHp;
  return Math.max(0, Math.round(reward + speedBonus + hpBonus));
}

export function scoreVerifiedBattle(
  mode: string,
  stage: number,
  encounter: TrustedEncounter,
  setup: CombatSetup,
  result: CombatResult,
  endlessWave = 0,
): VerifiedBattleScore {
  const won = result.winner === "hero";
  const damage = Math.max(0, Math.trunc(Number(result.damage) || 0));
  const turns = Math.max(1, Math.trunc(Number(result.turns) || 0) + 1);
  const heroHp = Math.max(0, Math.trunc(Number(result.hero_hp) || 0));
  const score = mode === "endless"
    ? endlessBattleScore(endlessWave, setup, result)
    : storyBattleScore(stage, encounter, setup, result);
  return { score, damage, turns, hero_hp: heroHp, won };
}
