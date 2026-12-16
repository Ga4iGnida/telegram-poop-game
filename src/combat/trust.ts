import type { Env } from "../env";
import { baseGameConfig } from "../game/config";
import { getOrCreateMetaProfile, getPlayerAllies, getTalentsState } from "../db/meta";
import { getCampaignProgress } from "../db/campaign";
import { first } from "../db/client";
import { getPlayerCards } from "../db/shop";
import type { CombatSetup } from "./sim";

export interface TrustedCombatContext {
  userId: number;
  runId: string;
  mode: string;
  stage: number;
  difficulty: number;
  hero: string;
}

export interface TrustedEncounter {
  id: string;
  kind: "boss" | "creep" | "elite" | "endless";
  stage: number;
}

export type TrustedSetupResult =
  | { ok: true; encounter: TrustedEncounter }
  | { ok: false; reason: string };

type AnyObj = Record<string, any>;

function int(value: unknown): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
}

function hardmodeRow(config: AnyObj, tier: number): AnyObj {
  const rows = Array.isArray(config.hardmode?.tiers) ? config.hardmode.tiers : [];
  return rows.find((row: AnyObj) => Number(row.tier) === tier) || {};
}

function stageBoss(config: AnyObj, stage: number): AnyObj | null {
  const bosses = Array.isArray(config.bosses) ? config.bosses : [];
  return bosses.find((b: AnyObj) => Number(b.stage) === stage) || bosses[stage - 1] || null;
}

function heroMaxHp(config: AnyObj, heroId: string, talents: AnyObj, closedCases: number): number {
  const hero = (config.heroes && config.heroes[heroId]) || config.hero || {};
  const stats = talents?.computed_stats || {};
  const base = (Number(hero.max_hp) || 0) + (Number(stats.max_hp) || 0);
  const scaled = Math.round(base * (1 + (Number(stats.max_hp_pct) || 0)));
  return scaled + Math.min(24, Math.max(0, closedCases) * 2);
}

function closedCaseCount(profile: AnyObj): number {
  const clears = profile?.stats?.story_stage_clears;
  if (!clears || typeof clears !== "object") return 0;
  let count = 0;
  for (let stage = 1; stage <= 12; stage += 1) if (Number(clears[String(stage)]) > 0) count += 1;
  return count;
}

function expectedBossStats(
  config: AnyObj,
  stage: number,
  difficulty: number,
  enemyHpMult: number,
): { boss: AnyObj; creeps: AnyObj[]; elite: AnyObj | null; hmHp: number; talentHp: number; dmgMult: number } | null {
  const boss = stageBoss(config, stage);
  if (!boss) return null;
  const hm = hardmodeRow(config, difficulty);
  const creeps = Array.isArray(boss.creeps) ? boss.creeps : [];
  const elite = (config.story_fork?.elites && config.story_fork.elites[String(stage)]) || null;
  return {
    boss,
    creeps,
    elite,
    hmHp: Number(hm.hp_mult) || 1,
    talentHp: 1 + (Number(enemyHpMult) || 0),
    dmgMult: Number(hm.dmg_mult) || 1,
  };
}

function validateMove(move: AnyObj, expected: AnyObj | undefined, dmgMult: number): boolean {
  if (!expected) return false;
  if (String(move.type || "attack") !== String(expected.type || "attack")) return false;
  const fields = ["block", "self_dmg", "poison", "burn", "weak", "vuln", "hits", "atk_up", "heal", "tax", "drain", "frost"] as const;
  const expectedDmg = Number(expected.dmg) > 0
    ? Math.max(1, Math.round(Number(expected.dmg) * dmgMult))
    : 0;
  if (int(move.dmg) !== expectedDmg) return false;
  for (const field of fields) {
    const want = int(expected[field]);
    if (int(move[field]) !== want) return false;
  }
  if (expected.no_stack && move.no_stack === undefined) (move as AnyObj).no_stack = true;
  if (Boolean(expected.no_stack) !== Boolean(move.no_stack)) return false;
  if (expected.summon && !move.summon) (move as AnyObj).summon = expected.summon;
  if (Boolean(expected.summon) !== Boolean(move.summon)) return false;
  if (expected.summon && move.summon) {
    for (const key of ["id", "atk", "hp", "max_hp", "value", "deathrattle_dmg"]) {
      if (int(move.summon[key]) !== int(expected.summon[key])) return false;
    }
  }
  return true;
}

function sameMechanic(actual: unknown, expected: unknown): boolean {
  const a = actual && typeof actual === "object" && !Array.isArray(actual) ? actual as AnyObj : null;
  const e = expected && typeof expected === "object" && !Array.isArray(expected) ? expected as AnyObj : null;
  if (!a || !e) return !a && !e;
  if (String(a.id || "") !== String(e.id || "")) return false;
  for (const key of ["val", "min", "max", "pct", "turns", "threshold"]) {
    if (e[key] === undefined) continue;
    if (Math.abs((Number(a[key]) || 0) - (Number(e[key]) || 0)) > 0.0001) return false;
  }
  return true;
}

function ownedCardLevel(
  cardId: string,
  config: AnyObj,
  owned: Record<string, number>,
  heroId: string,
  allowSpecialLegendary = false,
): number | null {
  const card = config.cards?.[cardId];
  const unique = ((config.heroes?.[heroId]?.unique_cards) || []).some((c: AnyObj) => c.id === cardId);
  const heroStarter = Array.isArray(config.heroes?.[heroId]?.starter_deck)
    && (config.heroes[heroId].starter_deck as string[]).includes(cardId);
  if (!card && !unique) return null;
  const maxLevel = Math.max(1, Math.min(10, Array.isArray(card?.levels) ? card.levels.length : 10));
  const level = Number(owned[cardId]);
  if (Number.isFinite(level) && level > 0) return Math.min(maxLevel, Math.trunc(level));
  if (card?.starter || unique || heroStarter) return 1;
  if (allowSpecialLegendary && String(card?.rarity || "") === "legendary") return 1;
  return null;
}

/**
 * Rejects client-supplied authoritative stats. Run-transient values (current
 * HP, energy, short buffs, item rewards) remain bounded; immutable identity,
 * caps, deck ownership and encounter data are rebuilt from D1 + config.
 */
export async function validateCombatSetup(
  env: Env,
  setup: CombatSetup,
  ctx: TrustedCombatContext,
): Promise<TrustedSetupResult> {
  if (!Number.isFinite(ctx.userId) || ctx.userId <= 0) return { ok: false, reason: "bad_user" };
  if (ctx.difficulty < 0 || ctx.difficulty > 10) return { ok: false, reason: "bad_difficulty" };
  if (ctx.mode !== "endless" && (ctx.stage < 1 || ctx.stage > 12)) return { ok: false, reason: "bad_stage" };
  if (setup.hero.id !== ctx.hero) return { ok: false, reason: "hero_mismatch" };

  const config = baseGameConfig() as AnyObj;
  const [profile, talents, owned, playerAllies, wonBattlesRow] = await Promise.all([
    getOrCreateMetaProfile(env, ctx.userId),
    getTalentsState(env, ctx.userId),
    getPlayerCards(env, ctx.userId),
    getPlayerAllies(env, ctx.userId),
    ctx.mode === "story"
      ? first<{ cnt: number }>(
        env,
        "SELECT COUNT(*) AS cnt FROM game_battle_results WHERE user_id = ? AND run_id = ? AND won = 1",
        ctx.userId,
        ctx.runId,
      )
      : Promise.resolve(null),
  ]);
  const campaign = await getCampaignProgress(env, ctx.userId, profile);
  const stats = talents?.computed_stats || {};
  const trustedTalents: Record<string, number> = {};
  for (const [key, raw] of Object.entries(stats)) {
    const value = Number(raw);
    if (Number.isFinite(value)) trustedTalents[key] = Math.max(-10, Math.min(10, value));
  }
  // Client-supplied talents are never trusted: overwrite with the D1 snapshot.
  setup.talents = trustedTalents;
  const unlocked = Array.isArray(profile.unlocked_heroes) ? profile.unlocked_heroes : ["tanya"];
  const setupActId = String((setup as AnyObj)?.act_id || "");
  const isCanonicalActHero = (setupActId === "act2" && ctx.hero === "liza")
    || (setupActId === "act3" && ctx.hero === "rita")
    || (setupActId === "act4" && (ctx.hero === "jenya" || ctx.hero === "artem" || ctx.hero === "ruslan"))
    || (setupActId === "act5" && ["tanya", "liza", "rita", "jenya", "artem", "ruslan"].includes(ctx.hero));
  if (!unlocked.includes(ctx.hero) && !isCanonicalActHero) return { ok: false, reason: "hero_not_unlocked" };

  const baseCases = closedCaseCount(profile);
  const campSet = new Set<number>();
  for (const [k, v] of Object.entries((profile?.stats?.story_stage_clears as Record<string, unknown>) || {})) {
    const n = Number(k);
    if (Number.isInteger(n) && n >= 1 && n <= 12 && Number(v) > 0) campSet.add(n);
  }
  for (const act of campaign?.acts || []) {
    for (const ch of act?.chapters || []) {
      if (ch?.cleared && ch.stage >= 1 && ch.stage <= 12) campSet.add(ch.stage);
    }
  }
  const expectedMaxHp = heroMaxHp(config, ctx.hero, talents, baseCases);
  const expectedCampMaxHp = heroMaxHp(config, ctx.hero, talents, campSet.size);
  // Forks and camp rewards can add +12 max HP; Endless trader max_hp_up can stack +12 per purchase.
  const validEndlessMaxHp = ctx.mode === "endless"
    && ((setup.hero.max_hp >= expectedMaxHp && (setup.hero.max_hp - expectedMaxHp) % 12 === 0 && setup.hero.max_hp <= expectedMaxHp + 120)
      || (setup.hero.max_hp >= expectedCampMaxHp && (setup.hero.max_hp - expectedCampMaxHp) % 12 === 0 && setup.hero.max_hp <= expectedCampMaxHp + 120));
  const validHpSet = new Set([expectedMaxHp, expectedMaxHp + 12, expectedCampMaxHp, expectedCampMaxHp + 12]);
  if (!validEndlessMaxHp && !validHpSet.has(setup.hero.max_hp)) {
    return { ok: false, reason: "hero_max_hp_mismatch" };
  }
  if (setup.hero.hp <= 0 || setup.hero.hp > setup.hero.max_hp) return { ok: false, reason: "hero_hp_invalid" };
  const heroObj = (config.heroes && config.heroes[ctx.hero]) || {};
  const maxEnergyPerTurn = Math.max(3, int(heroObj.energy) || 3) + 2;
  if (setup.hero.energy < 0 || setup.hero.energy > 100) return { ok: false, reason: "hero_energy_invalid" };
  if (setup.hero.energy_per_turn < 1 || setup.hero.energy_per_turn > maxEnergyPerTurn) return { ok: false, reason: "hero_energy_invalid" };
  // Recompute starting energy from server config + D1 talents.
  const serverEnergyPerTurn = Math.max(3, int(heroObj.energy) || 3) + Math.max(0, Math.round(trustedTalents.energy_per_turn || 0));
  const serverTurn1Energy = int(heroObj.passive?.turn1_energy || 0) + Math.max(0, Math.round(trustedTalents.turn1_energy || 0));
  setup.hero.energy_per_turn = serverEnergyPerTurn;
  setup.hero.energy = serverEnergyPerTurn + serverTurn1Energy;
  const allowedCards = new Set<string>([
    ...Object.keys(config.cards || {}),
    ...(((heroObj.unique_cards as AnyObj[]) || []).map((c) => c.id)),
  ]);
  const isSpecialMode = Boolean(setup.secret_boss_id || (setup.act_id && setup.act_id !== "act1" && setup.act_id !== "1"));
  const maxRunRewards = ctx.mode === "story" ? Math.min(20, Math.max(0, Number(wonBattlesRow?.cnt) || 0)) : 0;
  const rawRewards = Array.isArray((setup as AnyObj).run_reward_cards)
    ? ((setup as AnyObj).run_reward_cards as unknown[]).map(String).slice(0, maxRunRewards)
    : [];
  const runRewardSet = new Set<string>(
    rawRewards.filter((cid) => {
      const c = config.cards?.[cid];
      return Boolean(c && String(c.rarity || "") !== "legendary");
    }),
  );
  if (!Array.isArray(setup.deck) || setup.deck.length < 8) {
    return { ok: false, reason: "deck_too_small" };
  }
  const cardCounts = new Map<string, number>();
  let specialLegCount = 0;
  for (const cardId of setup.deck) {
    if (!allowedCards.has(cardId)) return { ok: false, reason: "unknown_card" };
    const card = config.cards?.[cardId];
    const isUnownedLeg = String(card?.rarity || "") === "legendary" && !(Number(owned[cardId]) > 0);
    if (isUnownedLeg) {
      specialLegCount += 1;
      if (specialLegCount > 1) return { ok: false, reason: "unowned_card" };
    }
    const level = ownedCardLevel(cardId, config, owned, ctx.hero, isSpecialMode || isUnownedLeg || runRewardSet.has(cardId));
    if (level === null) return { ok: false, reason: "unowned_card" };
    const wanted = int(setup.card_levels?.[cardId] || 1);
    if (wanted < 1 || wanted > level) return { ok: false, reason: "card_level_invalid" };
    const count = (cardCounts.get(cardId) || 0) + 1;
    const maxCopies = Number(card?.cooldown) > 0 ? 1 : 5;
    if (count > maxCopies) return { ok: false, reason: "card_copies_invalid" };
    cardCounts.set(cardId, count);
  }
  for (const [cardId, level] of Object.entries(setup.card_levels || {})) {
    if (!allowedCards.has(cardId)) return { ok: false, reason: "unknown_card" };
    const isSpecialLeg = String(config.cards?.[cardId]?.rarity || "") === "legendary" && setup.deck.includes(cardId);
    const maxLevel = ownedCardLevel(cardId, config, owned, ctx.hero, isSpecialMode || isSpecialLeg || runRewardSet.has(cardId));
    if (maxLevel === null || int(level) < 1 || int(level) > maxLevel) {
      return { ok: false, reason: "card_level_invalid" };
    }
  }
  // Hand and piles are client-supplied too. They may contain fewer cards than
  // the deck (played/exhausted cards), but never more copies than the deck owns.
  const deckCounts = new Map<string, number>();
  for (const cardId of setup.deck) deckCounts.set(cardId, (deckCounts.get(cardId) || 0) + 1);
  const visibleCounts = new Map<string, number>();
  for (const pile of [setup.hand, setup.draw_pile, setup.discard_pile]) {
    if (!Array.isArray(pile)) return { ok: false, reason: "pile_invalid" };
    for (const cardId of pile) {
      const count = (visibleCounts.get(cardId) || 0) + 1;
      if (count > (deckCounts.get(cardId) || 0)) return { ok: false, reason: "pile_card_invalid" };
      visibleCounts.set(cardId, count);
    }
  }
  const knownItems = new Set((Array.isArray(config.items) ? config.items : []).map((item: AnyObj) => String(item.id)));
  const seenItems = new Set<string>();
  if ((setup.items || []).length > 14) return { ok: false, reason: "item_invalid" };
  for (const item of setup.items || []) {
    if (!knownItems.has(item) || seenItems.has(item)) return { ok: false, reason: "item_invalid" };
    seenItems.add(item);
  }
  const knownAllies = new Set(Object.keys(config.allies || {}));
  for (const [allyId, level] of Object.entries(setup.ally_levels || {})) {
    const ownedAllyLv = Math.max(1, int(playerAllies?.[allyId]?.level) || 1);
    if (!knownAllies.has(allyId) || int(level) < 1 || int(level) > ownedAllyLv) {
      return { ok: false, reason: "ally_invalid" };
    }
  }
  // Overwrite card_levels and ally_levels from D1 so client cannot inflate or cherry-pick levels.
  const serverCardLevels: Record<string, number> = {};
  for (const cardId of setup.deck) {
    const lv = ownedCardLevel(cardId, config, owned, ctx.hero, isSpecialMode || String(config.cards?.[cardId]?.rarity || "") === "legendary");
    if (lv !== null) serverCardLevels[cardId] = lv;
  }
  setup.card_levels = serverCardLevels;
  const serverAllyLevels: Record<string, number> = {};
  for (const allyId of Object.keys(config.allies || {})) {
    serverAllyLevels[allyId] = Math.max(1, int(playerAllies?.[allyId]?.level) || 1);
  }
  setup.ally_levels = serverAllyLevels;

  if (ctx.mode === "endless") {
    const bossId = String(setup.boss.id || "");
    if (!bossId) return { ok: false, reason: "encounter_mismatch" };
    if (setup.boss.atk !== 0) return { ok: false, reason: "boss_atk_invalid" };
    if (!Number.isFinite(setup.boss.max_hp) || setup.boss.max_hp < 10 || setup.boss.max_hp > 500_000) {
      return { ok: false, reason: "boss_max_hp_mismatch" };
    }
    const moves = Array.isArray(setup.boss.moves) ? setup.boss.moves : [];
    if (!moves.length || moves.length > 12) return { ok: false, reason: "boss_moves_mismatch" };
    for (const move of moves) {
      if (Number(move.dmg) < 0 || Number(move.dmg) > 500) return { ok: false, reason: "boss_move_mismatch" };
      if (Number(move.block) < 0 || Number(move.block) > 2_000) return { ok: false, reason: "boss_move_mismatch" };
    }
    return {
      ok: true,
      encounter: { id: bossId, kind: "endless", stage: ctx.stage },
    };
  }
  if (ctx.mode === "raid") {
    const bossId = String(setup.boss.id || "");
    if (!bossId) return { ok: false, reason: "encounter_mismatch" };
    if (setup.boss.atk !== 0) return { ok: false, reason: "boss_atk_invalid" };
    const raidEv = (config.raid_event && typeof config.raid_event === "object" ? config.raid_event : {}) as AnyObj;
    const kents = Array.isArray(raidEv.kents) ? (raidEv.kents as AnyObj[]) : [];
    const matchedKent = kents.find((k) => String(k.id || "") === bossId);
    // Main-boss ids come from the server config, never from the client's is_creep flag:
    // otherwise any forged enemy with is_creep=false was accepted.
    const raidEvents = Array.isArray(config.raid_events) ? (config.raid_events as AnyObj[]) : [];
    const mainBossIds = new Set<string>(["raid_boss"]);
    for (const ev of [raidEv, ...raidEvents]) {
      for (const id of [String(ev.id || ev.event_id || ""), String((ev.boss as AnyObj | undefined)?.id || "")]) {
        if (id) mainBossIds.add(id);
      }
    }
    const isMainBoss = mainBossIds.has(bossId) || bossId.startsWith("sonya");
    if (!matchedKent && !isMainBoss) return { ok: false, reason: "encounter_mismatch" };
    const minHp = matchedKent ? Math.max(10, int(matchedKent.hp || matchedKent.max_hp || 40)) : 1000;
    if (!Number.isFinite(setup.boss.max_hp) || setup.boss.max_hp < minHp || setup.boss.max_hp > 5_000_000) {
      return { ok: false, reason: "boss_max_hp_mismatch" };
    }
    const moves = Array.isArray(setup.boss.moves) ? setup.boss.moves : [];
    if (!moves.length || moves.length > 12) return { ok: false, reason: "boss_moves_mismatch" };
    let hasDamageMove = false;
    for (const move of moves) {
      const dmg = Number(move.dmg);
      if (dmg < 0 || dmg > 500) return { ok: false, reason: "boss_move_mismatch" };
      if (dmg > 0) hasDamageMove = true;
      if (Number(move.block) < 0 || Number(move.block) > 2_000) return { ok: false, reason: "boss_move_mismatch" };
    }
    if (!hasDamageMove) return { ok: false, reason: "boss_moves_mismatch" };
    return {
      ok: true,
      encounter: { id: bossId, kind: "boss", stage: 1 },
    };
  }
  if (ctx.mode !== "story") return { ok: false, reason: "mode_not_supported" };

  // Support Acts II-V and Secret Bosses directly from config with full validation
  const actId = String(setup.act_id || "");
  const secretBossId = String(setup.secret_boss_id || "");
  if (secretBossId || (actId && actId !== "act1" && actId !== "1")) {
    const pStats = (profile.stats || {}) as AnyObj;
    const replayAll = Boolean(pStats.act5_cleared);
    if (secretBossId && !replayAll) return { ok: false, reason: "postgame_locked" };
    if (secretBossId && actId) return { ok: false, reason: "encounter_mismatch" };
    if (!replayAll) {
      if (actId === "act2" && !profile.story_cleared_tanya && !pStats.act1_cleared && !unlocked.includes("liza")) return { ok: false, reason: "act_locked" };
      if (actId === "act3" && !pStats.act2_cleared && !unlocked.includes("rita")) return { ok: false, reason: "act_locked" };
      if (actId === "act4" && !pStats.act3_cleared && !unlocked.includes("jenya")) return { ok: false, reason: "act_locked" };
      if (actId === "act5" && !pStats.act4_cleared) return { ok: false, reason: "act_locked" };
    }
    const expectedSpecialStage: Record<string, number> = { act2: 9, act3: 10, act4: 11, act5: 12 };
    if (actId && expectedSpecialStage[actId] && ctx.stage !== expectedSpecialStage[actId]) {
      return { ok: false, reason: "stage_mismatch" };
    }

    const actPools: Record<string, AnyObj[]> = {
      act2: (config.act2_liza_bosses as AnyObj[]) || [],
      act3: (config.act3_rita_bosses as AnyObj[]) || [],
      act4: (config.act4_bosses as AnyObj[]) || [],
      act5: config.act5_super_ex ? [config.act5_super_ex as AnyObj] : [],
    };
    const pool = secretBossId ? ((config.secret_bosses as AnyObj[]) || []) : (actPools[actId] || []);
    const targetId = secretBossId || String(setup.boss.id || "");
    if (secretBossId && String(setup.boss.id || "") !== secretBossId) return { ok: false, reason: "encounter_mismatch" };
    const specialBoss = pool.find((b) => String(b?.id || "") === targetId);
    if (!specialBoss) return { ok: false, reason: "encounter_mismatch" };
    const hmRow = hardmodeRow(config, ctx.difficulty);
    const hmHp = Math.max(0.5, Number(hmRow.hp_mult || 1));
    const hmDmg = Math.max(0.5, Number(hmRow.dmg_mult || 1));
    const talentHp = 1 + Math.max(0, Math.min(0.4, Number(stats.enemy_hp_mult) || 0));
    const expectedMax = Math.max(10, Math.round(Math.max(1, Math.round((Number(specialBoss.hp) || 200) * hmHp)) * talentHp));
    if (setup.boss.max_hp !== expectedMax) return { ok: false, reason: "boss_max_hp_mismatch" };
    if (setup.boss.hp <= 0 || setup.boss.hp > setup.boss.max_hp) return { ok: false, reason: "boss_hp_invalid" };
    if (setup.boss.atk !== 0) return { ok: false, reason: "boss_atk_invalid" };
    const hmModsSpecial = Array.isArray(hmRow.mods) ? hmRow.mods.map(String) : [];
    const hmShieldModSpecial = (Array.isArray(config.hardmode?.modifiers) ? config.hardmode.modifiers : [])
      .find((mod: AnyObj) => String(mod.id) === "hm_start_shield");
    const hmShieldPctSpecial = Number(hmShieldModSpecial?.hook?.val ?? hmShieldModSpecial?.val ?? 0.12) || 0;
    const spStartShield = (specialBoss.mechanic && String(specialBoss.mechanic.id || "").includes("start_shield")
      ? Math.max(0, Number(specialBoss.mechanic.val) || 0) : 0)
      + (hmModsSpecial.includes("hm_start_shield") ? Math.round(expectedMax * hmShieldPctSpecial) : 0);
    (setup.boss as AnyObj).block = Math.max(0, spStartShield);
    const expectedMoves = Array.isArray(specialBoss.moves) ? specialBoss.moves : [];
    if ((setup.boss.moves || []).length !== expectedMoves.length) return { ok: false, reason: "boss_moves_mismatch" };
    const expMoveMap = new Map(expectedMoves.map((m: AnyObj) => [String(m.id), m]));
    for (const move of setup.boss.moves || []) {
      if (!validateMove(move, expMoveMap.get(String(move.id)), hmDmg)) return { ok: false, reason: "boss_move_mismatch" };
    }
    if (specialBoss.mechanic) (setup.boss as AnyObj).mechanic = specialBoss.mechanic;
    if (!sameMechanic(setup.boss.mechanic, specialBoss.mechanic || null)) return { ok: false, reason: "boss_mechanic_mismatch" };
    if (specialBoss.phase2) {
      const p2 = { ...(specialBoss.phase2 as AnyObj) };
      if (Number(p2.shield) > 0) p2.shield = Math.round(Number(p2.shield) * hmHp);
      (setup.boss as AnyObj).phase2 = p2;
    }
    // Enforce server-authoritative solo_mode & team_roster for special bosses.
    const expectedRoster = Array.isArray(specialBoss.team_roster)
      ? specialBoss.team_roster.map(String)
      : Array.isArray(specialBoss.team)
        ? specialBoss.team.map(String)
        : null;
    if (expectedRoster && expectedRoster.length > 0) {
      (setup as AnyObj).team_roster = expectedRoster;
      (setup as AnyObj).solo_mode = false;
    } else if (specialBoss.solo_mode !== undefined) {
      (setup as AnyObj).solo_mode = Boolean(specialBoss.solo_mode);
    }
    // Do not trust client-supplied sympathy multipliers; clamp to neutral unless overridden by server.
    (setup as AnyObj).ally_sympathy_mult = 1;
    (setup as AnyObj).ally_sympathy_tier = "neutral";
    return {
      ok: true,
      encounter: {
        id: targetId,
        kind: "boss",
        stage: ctx.stage,
      },
    };
  }

  const expected = expectedBossStats(config, ctx.stage, ctx.difficulty, Number(stats.enemy_hp_mult) || 0);
  if (!expected) return { ok: false, reason: "stage_not_supported" };
  const bossId = String(setup.boss.id || "");
  const creep = expected.creeps.find((c: AnyObj) => c.id === bossId) || null;
  const isElite = bossId === `elite_${expected.boss.id}`;
  const isBoss = bossId === expected.boss.id;
  if (!isBoss && !creep && !isElite) return { ok: false, reason: "encounter_mismatch" };
  if (int(setup.boss.stage) !== ctx.stage) return { ok: false, reason: "stage_mismatch" };
  if (Boolean(setup.boss.is_creep) !== Boolean(creep || isElite)) return { ok: false, reason: "enemy_kind_mismatch" };

  const scaledBase = (baseHp: number) => Math.max(1, Math.round(baseHp * expected.hmHp));
  const expectedMax = isBoss
    ? Math.max(10, Math.round(scaledBase(Number(expected.boss.max_hp) || 1) * expected.talentHp))
    : creep
      ? Math.max(10, Math.round(scaledBase(Number(creep.max_hp) || 1) * expected.talentHp))
      : Math.max(10, Math.round(
        Math.max(20, Math.round(scaledBase(Number(expected.boss.max_hp) || 1) * (Number(expected.elite?.hp_pct) || 0.5)))
        * expected.talentHp,
      ));
  if (setup.boss.max_hp !== expectedMax) return { ok: false, reason: "boss_max_hp_mismatch" };
  if (setup.boss.hp <= 0 || setup.boss.hp > setup.boss.max_hp) return { ok: false, reason: "boss_hp_invalid" };
  if (setup.boss.atk !== 0) return { ok: false, reason: "boss_atk_invalid" };
  if (Math.abs(Number(setup.boss.atk_bonus) || 0) > 100 || Math.abs(Number(setup.boss.temp_atk_bonus) || 0) > 100) {
    return { ok: false, reason: "boss_atk_invalid" };
  }
  const startMechanic = isBoss ? expected.boss.mechanic : creep?.mechanic;
  const baseStartShield = startMechanic && String(startMechanic.id || "").includes("start_shield")
    ? Math.max(0, Number(startMechanic.val) || 0)
    : 0;
  const hmRow = hardmodeRow(config, ctx.difficulty);
  const hmMods = Array.isArray(hmRow.mods) ? hmRow.mods.map(String) : [];
  const hmShieldMod = (Array.isArray(config.hardmode?.modifiers) ? config.hardmode.modifiers : [])
    .find((mod: AnyObj) => String(mod.id) === "hm_start_shield");
  const hmShieldPct = Number(hmShieldMod?.hook?.val ?? hmShieldMod?.val ?? 0.12) || 0;
  const hardmodeStartShield = hmMods.includes("hm_start_shield") ? Math.round(expectedMax * hmShieldPct) : 0;
  (setup.boss as AnyObj).block = Math.max(0, baseStartShield + hardmodeStartShield);
  (setup.boss as AnyObj).atk_bonus = 0;
  (setup.boss as AnyObj).temp_atk_bonus = startMechanic && String(startMechanic.id || "") === "haste_turn1"
    ? Math.max(0, Number(startMechanic.val) || 0)
    : 0;
  (setup.boss as AnyObj).evade_turns = startMechanic && String(startMechanic.id || "") === "evade_start"
    ? Math.max(0, Number(startMechanic.val) || 0)
    : 0;
  (setup.boss as AnyObj).stun_resist = Math.min(1, Math.max(0, Number(isBoss ? expected.boss.stun_resist : creep?.stun_resist) || 0));

  const scaleMove = (m: AnyObj, elite: boolean): AnyObj => {
    let dmg = Number(m.dmg) > 0 ? Math.max(1, Math.round(Number(m.dmg) * expected.dmgMult)) : 0;
    if (elite && dmg > 0) dmg = Math.max(1, Math.round(dmg * 0.8));
    return { ...m, dmg };
  };
  const expectedMoves: AnyObj[] = isBoss
    ? (expected.boss.moves || []).map((m: AnyObj) => scaleMove(m, false))
    : creep
      ? (creep.moves || []).map((m: AnyObj) => scaleMove(m, false))
      : expected.creeps.flatMap((c: AnyObj) => (c.moves || []).map((m: AnyObj) => scaleMove(m, true)));
  if ((setup.boss.moves || []).length !== expectedMoves.length) return { ok: false, reason: "boss_moves_mismatch" };
  const actualMoveIds = (setup.boss.moves || []).map((m: AnyObj) => String(m.id)).sort();
  const expectedMoveIds = expectedMoves.map((m: AnyObj) => String(m.id)).sort();
  if (actualMoveIds.some((id: string, i: number) => id !== expectedMoveIds[i])) {
    return { ok: false, reason: "boss_moves_mismatch" };
  }
  const moveById = new Map(expectedMoves.map((m: AnyObj) => [String(m.id), m]));
  for (const move of setup.boss.moves || []) {
    if (!validateMove(move, moveById.get(String(move.id)), 1)) {
      return { ok: false, reason: "boss_move_mismatch" };
    }
  }
  const expectedMechanic = isBoss ? expected.boss.mechanic : creep?.mechanic || null;
  // Older clients and reducer fixtures may omit the descriptive mechanic
  // object. Fill it from config so replay cannot drop a boss passive.
  if (expectedMechanic) {
    (setup.boss as AnyObj).mechanic = expectedMechanic;
  }
  if (!sameMechanic(setup.boss.mechanic, expectedMechanic)) {
    return { ok: false, reason: "boss_mechanic_mismatch" };
  }
  const expectedPhase = isBoss && expected.boss.phase2
    ? {
      ...expected.boss.phase2,
      shield: Math.round((Number(expected.boss.phase2.shield) || 0) * expected.hmHp),
      extra_move: expected.boss.phase2.extra_move
        ? scaleMove(expected.boss.phase2.extra_move, false)
        : null,
    }
    : null;
  const phase = setup.boss.phase2 as AnyObj | null;
  if (Boolean(phase) !== Boolean(expectedPhase)) return { ok: false, reason: "boss_phase_mismatch" };
  if (phase && expectedPhase) {
    for (const key of ["threshold", "shield", "atk_up", "reflect", "rage_gift"] as const) {
      if (Math.abs((Number(phase[key]) || 0) - (Number(expectedPhase[key]) || 0)) > 0.0001) {
        return { ok: false, reason: "boss_phase_mismatch" };
      }
    }
    const phaseMove = phase.extra_move;
    const expectedPhaseMove = expectedPhase.extra_move;
    if (Boolean(phaseMove) !== Boolean(expectedPhaseMove)) return { ok: false, reason: "boss_phase_mismatch" };
    if (phaseMove && expectedPhaseMove && (String(phaseMove.id) !== String(expectedPhaseMove.id) || int(phaseMove.dmg) !== int(expectedPhaseMove.dmg))) {
      return { ok: false, reason: "boss_phase_mismatch" };
    }
  }

  return {
    ok: true,
    encounter: {
      id: bossId,
      kind: isBoss ? "boss" : isElite ? "elite" : "creep",
      stage: ctx.stage,
    },
  };
}
