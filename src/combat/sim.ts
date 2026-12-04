import { baseGameConfig } from "../game/config";

// Deterministic reducer for the first server-side battle slice. It deliberately
// supports only a closed set of simple effects; callers must treat every other
// card/boss as unsupported rather than guess at client behavior.

export type CombatAction =
  | { type: "play"; card: string }
  | { type: "end" }
  | { type: "ult" };

export interface CombatSetup {
  seed: number;
  hero: {
    id?: string;
    hp: number;
    max_hp: number;
    energy: number;
    energy_per_turn: number;
    block: number;
    rage: number;
    combo?: number;
    crit_next?: number;
    crit_buff_turns?: number;
    crit_buff_pct?: number;
    frost_turns?: number;
    evade_turns?: number;
    block_retain_next?: number;
    bonus_energy_next?: number;
    debuff_immune_turns?: number;
    reflect_pct?: number;
  };
  boss: {
    id: string;
    name?: string;
    hp: number;
    max_hp: number;
    block: number;
    atk: number;
    atk_bonus?: number;
    frost_turns?: number;
    penalty?: number;
    evade_turns?: number;
    moves: Array<{ dmg?: number; block?: number; type?: string; self_dmg?: number }>;
    phase2?: { threshold: number; shield?: number; reflect?: number } | null;
    mechanic?: { id?: string; val?: number } | null;
  };
  deck: string[];
  hand: string[];
  draw_pile: string[];
  discard_pile: string[];
  card_levels: Record<string, number>;
  items?: string[];
}

export interface CombatActionRecord {
  action: CombatAction;
  rolls: number[];
}

interface CombatSummon {
  id: string;
  name: string;
  atk: number;
  hp: number;
  max_hp: number;
  tags: string[];
  value: number;
}

export interface CombatResult {
  supported: boolean;
  reason?: string;
  winner: "hero" | "boss" | "none";
  turns: number;
  damage: number;
  hero_hp: number;
  boss_hp: number;
  log: Array<{ t: number; d: number; hp: number; e: number }>;
}

const SUPPORTED_KEYS = new Set([
  "dmg", "block", "heal", "poison", "burn", "weak", "vuln", "stun", "draw",
  "energy", "self_dmg", "rage", "atk_strip", "shield_steal", "crit_next",
  "crit_turns", "crit_pct", "crit", "crit_if_no_shield", "hp_pct", "pierce",
  "hits", "cooldown", "base", "mult", "summon", "summon_buff", "summon_attack",
  "heal_summons", "frost", "lightning", "burn_bonus_if_shield", "burn_double",
  "tick_dots", "cleanse", "guaranteed_crit", "cd_reduce", "cd_reduce_all",
  "ally_cd_reduce", "energy_next", "block_retain", "debuff_immune", "evade",
  "penalty", "reflect", "strip_pct", "strip_all_shield", "shield_to_dmg_pct",
  "dmg_per_played", "dmg_from_dots", "atk_strip_total", "energy_if_debuff",
  "repeat_if_synergy",
  // Descriptive fields are not mechanics.
  "short_desc", "desc", "flavor", "note",
]);

const CARD_CACHE = new Map<string, Record<string, any>>();
for (const [id, def] of Object.entries((baseGameConfig().cards || {}) as Record<string, any>)) {
  CARD_CACHE.set(id, def);
}
for (const hero of Object.values((baseGameConfig().heroes || {}) as Record<string, any>)) {
  for (const card of (hero.unique_cards || []) as Record<string, any>[]) {
    if (card?.id) CARD_CACHE.set(String(card.id), card);
  }
}

function mulberry32(seed: number): () => number {
  let a = Math.trunc(seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function int(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function cardDef(id: string): Record<string, any> | null {
  return CARD_CACHE.get(id) || null;
}

const CARD_SUPPORT_OVERRIDES: Record<string, string> = {
  threat_contract: "rating_scaled_damage_not_supported",
  leg_akula_pirat_156: "summon_deathrattle_not_supported",
  patchout_zhirlione: "synergy_repeat_not_supported",
};

export function combatCardSupport(id: string, level = 1): { supported: boolean; reason?: string } {
  if (CARD_SUPPORT_OVERRIDES[id]) return { supported: false, reason: CARD_SUPPORT_OVERRIDES[id] };
  const def = cardDef(id);
  if (!def) return { supported: false, reason: "unknown_card" };
  const levels = Array.isArray(def.levels) ? def.levels : [];
  if (!levels.length) return { supported: false, reason: "no_levels" };
  const idx = Math.max(0, Math.min(levels.length - 1, int(level, 1) - 1));
  const stats = levels[idx];
  if (!stats || typeof stats !== "object") return { supported: false, reason: "no_stats" };
  const unsupported = Object.keys(stats as Record<string, unknown>).filter((key) => !SUPPORTED_KEYS.has(key));
  return unsupported.length
    ? { supported: false, reason: `effect_not_supported:${unsupported.sort().join(",")}` }
    : { supported: true };
}

export function combatHeroSupport(id: string): { supported: boolean; reason?: string } {
  return String(id || "") === "tanya" ? { supported: true } : { supported: false, reason: "hero_not_supported" };
}

function cardStats(id: string, level: number): Record<string, any> | null {
  const def = cardDef(id);
  if (!def) return null;
  const levels = Array.isArray(def.levels) ? def.levels : [];
  if (!levels.length) return null;
  const idx = Math.max(0, Math.min(levels.length - 1, int(level, 1) - 1));
  const stats = levels[idx];
  if (!stats || typeof stats !== "object") return null;
  for (const key of Object.keys(stats)) {
    if (!SUPPORTED_KEYS.has(key)) return null;
  }
  return stats;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function drawCards(state: {
  hand: string[];
  draw_pile: string[];
  discard_pile: string[];
}, count: number, rng: () => number): void {
  for (let i = 0; i < count; i += 1) {
    if (state.hand.length >= 6) break;
    if (!state.draw_pile.length) {
      if (!state.discard_pile.length) break;
      state.draw_pile = shuffle(state.discard_pile, rng);
      state.discard_pile = [];
    }
    const card = state.draw_pile.pop();
    if (card) state.hand.push(card);
  }
}

export function simulateBattle(setup: CombatSetup, actions: CombatActionRecord[]): CombatResult {
  const hero = {
    hp: Math.max(0, int(setup.hero.hp)),
    max_hp: Math.max(1, int(setup.hero.max_hp)),
    energy: Math.max(0, int(setup.hero.energy)),
    energy_per_turn: Math.max(1, int(setup.hero.energy_per_turn, 3)),
    block: Math.max(0, int(setup.hero.block)),
    rage: Math.max(0, int(setup.hero.rage)),
    combo: Math.max(0, int(setup.hero.combo)),
    crit_next: Math.max(0, Number(setup.hero.crit_next || 0)),
    crit_buff_turns: Math.max(0, int(setup.hero.crit_buff_turns)),
    crit_buff_pct: Math.max(0, Number(setup.hero.crit_buff_pct || 0)),
    frost_turns: Math.max(0, int(setup.hero.frost_turns)),
    evade_turns: Math.max(0, int(setup.hero.evade_turns)),
    block_retain_next: Math.max(0, int(setup.hero.block_retain_next)),
    bonus_energy_next: Math.max(0, int(setup.hero.bonus_energy_next)),
    debuff_immune_turns: Math.max(0, int(setup.hero.debuff_immune_turns)),
    reflect_pct: Math.max(0, Number(setup.hero.reflect_pct || 0)),
  };
  const boss = {
    id: String(setup.boss.id || "boss"),
    name: String(setup.boss.name || setup.boss.id || "boss"),
    hp: Math.max(0, int(setup.boss.hp)),
    max_hp: Math.max(1, int(setup.boss.max_hp)),
    block: Math.max(0, int(setup.boss.block)),
    atk: Math.max(0, int(setup.boss.atk)),
    atk_bonus: int(setup.boss.atk_bonus),
    frost_turns: Math.max(0, int(setup.boss.frost_turns)),
    penalty: Math.max(0, int(setup.boss.penalty)),
    evade_turns: Math.max(0, int(setup.boss.evade_turns)),
    moves: Array.isArray(setup.boss.moves) && setup.boss.moves.length
      ? setup.boss.moves
      : [{ dmg: Math.max(1, int(setup.boss.atk)), type: "attack" }],
    move_index: 0,
    phase2: setup.boss.phase2 || null,
    phase2_done: false,
    poison: 0,
    burn: 0,
    burn_turns: 0,
    weak_turns: 0,
    vuln_turns: 0,
    stun_turns: 0,
    reflect: 0,
    mechanic: setup.boss.mechanic || null,
  };
  const state = {
    hand: setup.hand.slice(0, 10),
    draw_pile: setup.draw_pile.slice(),
    discard_pile: setup.discard_pile.slice(),
    card_levels: setup.card_levels || {},
    items: setup.items || [],
    summons: [] as CombatSummon[],
    enemy_summons: [] as CombatSummon[],
    cooldowns: {} as Record<string, number>,
    turns: 0,
    damage: 0,
    log: [] as Array<{ t: number; d: number; hp: number; e: number }>,
    last_played: "",
  };
  const rng = mulberry32(setup.seed);
  let actionIndex = 0;
  let lastTurnDamage = 0;
  let result: CombatResult | null = null;

  const unsupported = (reason: string): CombatResult => ({
    supported: false,
    reason,
    winner: "none",
    turns: state.turns,
    damage: state.damage,
    hero_hp: hero.hp,
    boss_hp: boss.hp,
    log: state.log,
  });

  if (state.items.length) return unsupported("items_not_supported");
  if (String(setup.hero.id || "tanya") !== "tanya") return unsupported("hero_not_supported");
  if (!["creep_vanya_1", "creep_vanya_2", "vanya"].includes(boss.id)) {
    return unsupported("boss_not_supported");
  }

  const triggerPhase2 = () => {
    if (!boss.phase2 || boss.phase2_done) return;
    if (boss.hp > boss.max_hp * Number(boss.phase2.threshold || 0.5)) return;
    boss.phase2_done = true;
    boss.block += Math.max(0, int(boss.phase2.shield));
    boss.reflect = Math.max(boss.reflect, int(boss.phase2.reflect));
  };

  const takeHeroDamage = (raw: number, addBossAtk = true) => {
    let dmg = Math.max(0, int(raw) + (addBossAtk ? boss.atk_bonus : 0));
    if (boss.weak_turns > 0) dmg = Math.round(dmg * 0.65);
    if (boss.frost_turns > 0) dmg = Math.round(dmg * 0.75);
    if (hero.frost_turns > 0) dmg = Math.round(dmg * 0.75);
    if (dmg > 0 && hero.evade_turns > 0 && rng() < 0.7) dmg = 0;
    if (dmg > 0 && hero.reflect_pct > 0) {
      dealBossDamage(Math.max(1, Math.round(dmg * hero.reflect_pct)), true, false);
    }
    const absorbed = Math.min(hero.block, dmg);
    hero.block -= absorbed;
    dmg -= absorbed;
    hero.hp = Math.max(0, hero.hp - dmg);
  };

  const dealBossDamage = (raw: number, pierce: boolean, canCrit: boolean, guaranteedCrit = false, critBonus = 0): number => {
    if (boss.hp <= 0) return 0;
    let dmg = Math.max(0, Math.round(raw));
    if (!dmg) return 0;
    if (boss.vuln_turns > 0) dmg = Math.round(dmg * 1.35);
    const critChance = Math.min(1, 0.08 + Math.max(0, hero.combo - 1) * 0.04 + hero.crit_next
      + critBonus + (hero.crit_buff_turns > 0 ? hero.crit_buff_pct : 0)
      + (boss.vuln_turns > 0 ? 0.2 : 0));
    const crit = canCrit && (guaranteedCrit || rng() < critChance);
    if (crit) dmg = Math.round(dmg * 1.55);
    if (!pierce && boss.block > 0) {
      const absorbed = Math.min(boss.block, dmg);
      boss.block -= absorbed;
      dmg -= absorbed;
    }
    hero.crit_next = 0;
    if (dmg > 0) {
      boss.hp = Math.max(0, boss.hp - dmg);
      state.damage += dmg;
      if (boss.mechanic?.id === "enrage_on_hit") boss.atk_bonus += Math.max(0, int(boss.mechanic.val, 1));
      if (boss.reflect > 0) takeHeroDamage(boss.reflect, false);
      triggerPhase2();
    }
    return dmg;
  };

  const applyPoison = (stacks: number) => {
    boss.poison += Math.max(0, int(stacks));
  };

  const applyBurn = (stacks: number) => {
    const value = Math.max(boss.burn, Math.max(0, int(stacks)));
    boss.burn = value;
    boss.burn_turns = value > 0 ? 2 + Math.floor(value / 5) : 0;
  };

  const applyFrost = (turns: number) => {
    if (int(turns) > 0) boss.frost_turns = Math.max(boss.frost_turns, int(turns));
  };

  const tickPoison = (decay = true): number => {
    if (boss.poison <= 0) return 0;
    const dmg = Math.max(1, Math.round(boss.poison * (1 + Number((baseGameConfig().balance || {}).poison_pct || 0))));
    boss.hp = Math.max(0, boss.hp - dmg);
    state.damage += dmg;
    if (decay) boss.poison = boss.poison > 1 ? Math.ceil(boss.poison / 2) : 0;
    return dmg;
  };

  const tickBurn = (tickDown = true): number => {
    if (boss.burn <= 0 || boss.burn_turns <= 0) return 0;
    let dmg = Math.max(0, Math.round(boss.burn));
    const absorbed = Math.min(boss.block, dmg);
    boss.block -= absorbed;
    dmg -= absorbed;
    boss.hp = Math.max(0, boss.hp - dmg);
    state.damage += dmg;
    if (tickDown) boss.burn_turns = Math.max(0, boss.burn_turns - 1);
    if (boss.burn_turns <= 0) boss.burn = 0;
    return dmg + absorbed;
  };

  const cleanseHero = () => {
    hero.frost_turns = 0;
    hero.debuff_immune_turns = Math.max(hero.debuff_immune_turns, 0);
  };

  const summonTag = (summon: CombatSummon, tag: string): boolean => summon.tags.includes(tag);

  const spawnSummon = (raw: unknown) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const info = raw as Record<string, any>;
    const id = String(info.id || "summon").slice(0, 64);
    const existing = state.summons.find((summon) => summon.id === id);
    const atk = Math.max(0, int(info.atk));
    const hp = Math.max(1, int(info.hp, 1));
    if (existing) {
      existing.atk += atk;
      existing.hp += hp;
      existing.max_hp += hp;
      return;
    }
    if (state.summons.length >= 2) state.summons.shift();
    state.summons.push({
      id,
      name: String(info.name || id).slice(0, 120),
      atk,
      hp,
      max_hp: hp,
      tags: Array.isArray(info.tags) ? info.tags.map((tag: unknown) => String(tag)) : [],
      value: Math.max(0, int(info.value)),
    });
  };

  const healSummons = (amount: number) => {
    for (const summon of state.summons) {
      summon.hp = Math.min(summon.max_hp, summon.hp + Math.max(0, int(amount)));
    }
  };

  const buffSummons = (raw: unknown) => {
    const value = raw && typeof raw === "object" ? raw as Record<string, any> : { atk: raw, hp: raw };
    const atk = Math.max(0, int(value.atk));
    const hp = Math.max(0, int(value.hp));
    for (const summon of state.summons) {
      summon.atk += atk;
      summon.hp += hp;
      summon.max_hp += hp;
    }
  };

  const attackSummons = () => {
    for (const summon of state.summons.slice()) {
      if (summon.hp <= 0) continue;
      if (summon.atk > 0) {
        dealBossDamage(summon.atk, summonTag(summon, "pierce"), false);
      }
      if (summonTag(summon, "poison")) applyPoison(summon.value || 1);
      if (summonTag(summon, "burn")) applyBurn(summon.value || 1);
      if (summonTag(summon, "heal")) hero.hp = Math.min(hero.max_hp, hero.hp + (summon.value || 1));
      if (summonTag(summon, "block")) hero.block += summon.value || 1;
      if (summonTag(summon, "steal_shield")) {
        const stolen = Math.min(boss.block, summon.value || 1);
        boss.block -= stolen;
        hero.block += stolen;
      }
    }
  };

  const lightningDamage = (raw: number): number => {
    const hit = Math.max(1, int(raw));
    return dealBossDamage(hit + boss.block, true, false);
  };

  const reduceCooldowns = (amount: number, all = false) => {
    const value = Math.max(0, int(amount));
    if (!value) return;
    for (const key of Object.keys(state.cooldowns)) {
      if (!all && !state.hand.includes(key)) continue;
      state.cooldowns[key] = Math.max(0, state.cooldowns[key] - value);
      if (!state.cooldowns[key]) delete state.cooldowns[key];
    }
  };

  const bossIsDebuffed = () => boss.poison > 0 || boss.burn > 0 || boss.frost_turns > 0
    || boss.weak_turns > 0 || boss.vuln_turns > 0 || boss.penalty > 0;

  const bossTurn = () => {
    if (boss.stun_turns > 0) {
      boss.stun_turns -= 1;
      return;
    }
    const move = boss.moves[boss.move_index % boss.moves.length];
    boss.move_index += 1;
    if (!move) return;
    if (move.type === "buff" || move.type === "attack" || move.type === "attack_self") {
      if (Number(move.block) > 0) boss.block += Math.max(0, int(move.block));
      if (Number(move.dmg) > 0) takeHeroDamage(int(move.dmg) + boss.atk);
    }
    if (move.type === "attack_self" && Number(move.self_dmg) > 0) {
      boss.hp = Math.max(0, boss.hp - Math.max(0, int(move.self_dmg)));
      state.damage += Math.max(0, int(move.self_dmg));
    }
    if (boss.penalty > 0 && boss.hp > 0) {
      dealBossDamage(boss.penalty, true, false);
    }
  };

  const endTurn = () => {
    if (state.log.length === 0 || state.log[state.log.length - 1].t !== state.turns + 1) {
      state.log.push({
        t: state.turns + 1,
        d: Math.max(0, state.damage - lastTurnDamage),
        hp: hero.hp,
        e: hero.energy,
      });
      lastTurnDamage = state.damage;
    }
    state.turns += 1;
    state.discard_pile.push(...state.hand);
    state.hand = [];
    for (const key of Object.keys(state.cooldowns)) {
      state.cooldowns[key] = Math.max(0, state.cooldowns[key] - 1);
      if (!state.cooldowns[key]) delete state.cooldowns[key];
    }
    if (hero.crit_buff_turns > 0) hero.crit_buff_turns -= 1;
    if (boss.poison > 0) tickPoison();
    if (boss.burn > 0 && boss.burn_turns > 0) tickBurn();
    if (boss.hp <= 0 || hero.hp <= 0) return;
    attackSummons();
    if (boss.hp <= 0 || hero.hp <= 0) return;
    bossTurn();
    if (boss.hp <= 0 || hero.hp <= 0) return;
    hero.energy = hero.energy_per_turn + hero.bonus_energy_next;
    hero.bonus_energy_next = 0;
    hero.combo = 0;
    if (hero.block_retain_next > 0) hero.block_retain_next = 0;
    else hero.block = 0;
    if (hero.frost_turns > 0) hero.frost_turns -= 1;
    if (hero.evade_turns > 0) hero.evade_turns -= 1;
    if (hero.debuff_immune_turns > 0) hero.debuff_immune_turns -= 1;
    if (boss.frost_turns > 0) boss.frost_turns -= 1;
    drawCards(state, 4, rng);
    if (boss.weak_turns > 0) boss.weak_turns -= 1;
    if (boss.vuln_turns > 0) boss.vuln_turns -= 1;
  };

  while (actionIndex < actions.length && boss.hp > 0 && hero.hp > 0) {
    const record = actions[actionIndex];
    actionIndex += 1;
    const action = record?.action;
    if (!action || (record.rolls || []).length) {
      // v1 uses the seed; client roll arrays belong to a later protocol.
      if (record?.rolls?.length) return unsupported("rolls_not_supported");
      return unsupported("malformed_action");
    }
    if (action.type === "end") {
      endTurn();
      continue;
    }
    if (action.type === "ult") return unsupported("ult_not_supported");
    if (action.type !== "play") return unsupported("action_not_supported");
    const card = String(action.card || "");
    const at = state.hand.indexOf(card);
    if (at < 0) return unsupported("card_not_in_hand");
    const def = cardDef(card);
    const st = cardStats(card, int(state.card_levels[card], 1));
    if (!def || !st) return unsupported("card_not_supported");
    if (state.cooldowns[card] > 0) return unsupported("card_on_cooldown");
    const cost = Math.max(0, int(def.cost));
    if (hero.energy < cost) return unsupported("not_enough_energy");
    hero.energy -= cost;
    state.hand.splice(at, 1);
    state.discard_pile.push(card);
    hero.combo += 1;
    hero.rage = Math.min(100, hero.rage + 3);
    const cd = Math.max(0, int(def.cooldown));
    if (cd > 0) state.cooldowns[card] = cd;
    state.last_played = card;

    const hadShield = boss.block > 0;
    if (st.strip_all_shield) boss.block = 0;
    if (Number(st.strip_pct) > 0) boss.block = Math.max(0, boss.block - Math.ceil(boss.block * Number(st.strip_pct)));
    if (Number(st.block) > 0) hero.block += Math.max(0, int(st.block));
    if (Number(st.heal) > 0) hero.hp = Math.min(hero.max_hp, hero.hp + Math.max(0, int(st.heal)));
    if (Number(st.rage) > 0) hero.rage = Math.min(100, hero.rage + int(st.rage));
    if (Number(st.energy) > 0) hero.energy += int(st.energy);
    if (Number(st.self_dmg) > 0) hero.hp = Math.max(0, hero.hp - int(st.self_dmg));
    if (Number(st.draw) > 0) drawCards(state, int(st.draw), rng);
    if (Number(st.poison) > 0) applyPoison(int(st.poison));
    if (Number(st.burn) > 0) {
      applyBurn(int(st.burn) + (hadShield ? Number(st.burn_bonus_if_shield || 0) : 0));
    }
    if (st.burn_double && boss.burn > 0) applyBurn(boss.burn * 2);
    if (Number(st.tick_dots) > 0) {
      for (let i = 0; i < Math.max(1, int(st.tick_dots)); i += 1) {
        tickPoison(false);
        tickBurn(false);
      }
    }
    if (Number(st.frost) > 0) applyFrost(int(st.frost));
    if (Number(st.weak) > 0) boss.weak_turns = Math.max(boss.weak_turns, int(st.weak));
    if (Number(st.vuln) > 0) boss.vuln_turns = Math.max(boss.vuln_turns, int(st.vuln));
    if (Number(st.crit_next) > 0) hero.crit_next = Math.max(hero.crit_next, Number(st.crit_next));
    if (st.guaranteed_crit) hero.crit_next = 1;
    if (Number(st.crit_turns) > 0) {
      hero.crit_buff_turns = Math.max(hero.crit_buff_turns, int(st.crit_turns));
      hero.crit_buff_pct = Math.max(hero.crit_buff_pct, Number(st.crit_pct || 0.2));
    }
    if (Number(st.stun) > 0 && rng() < Number(st.stun)) boss.stun_turns = Math.max(boss.stun_turns, 1);
    if (Number(st.atk_strip) > 0) boss.atk_bonus = Math.max(0, boss.atk_bonus - int(st.atk_strip));
    if (st.atk_strip_total) boss.atk_bonus = 0;
    if (Number(st.penalty) > 0) boss.penalty += int(st.penalty);
    if (Number(st.shield_steal) > 0) {
      const stolen = Math.min(boss.block, int(st.shield_steal));
      boss.block -= stolen;
      hero.block += stolen;
    }
    if (Number(st.energy_next) > 0) hero.bonus_energy_next += int(st.energy_next);
    if (st.block_retain) hero.block_retain_next = 1;
    if (Number(st.debuff_immune) > 0) hero.debuff_immune_turns = Math.max(hero.debuff_immune_turns, int(st.debuff_immune));
    if (Number(st.evade) > 0) hero.evade_turns = Math.max(hero.evade_turns, int(st.evade));
    if (st.cleanse) cleanseHero();
    if (Number(st.reflect) > 0) hero.reflect_pct = Math.max(hero.reflect_pct, 0.5);
    if (Number(st.cd_reduce) > 0) reduceCooldowns(int(st.cd_reduce), false);
    if (Number(st.cd_reduce_all) > 0) reduceCooldowns(int(st.cd_reduce_all), true);
    if (st.summon) spawnSummon(st.summon);
    if (st.summon_buff) buffSummons(st.summon_buff);
    if (st.summon_attack) attackSummons();
    if (Number(st.heal_summons) > 0) healSummons(int(st.heal_summons));
    if (Number(st.energy_if_debuff) > 0 && bossIsDebuffed()) hero.energy += int(st.energy_if_debuff);
    if (Number(st.dmg) > 0 || Number(st.dmg_per_played) > 0 || Number(st.dmg_from_dots) > 0 || Number(st.shield_to_dmg_pct) > 0 || st.base) {
      let raw = Number(st.dmg || 0);
      raw += Math.round(Number(st.shield_to_dmg_pct || 0) * hero.block);
      raw += Math.round(Number(st.dmg_per_played || 0) * Math.max(0, hero.combo - 1));
      raw += Number(st.dmg_from_dots || 0) ? boss.poison + boss.burn : 0;
      if (st.base) raw = Number(st.base) + Math.round(Number(st.mult || 1) * (boss.max_hp > 0 ? 1 : 1));
      const hits = Math.max(1, int(st.hits, 1));
      const pierce = Boolean(st.pierce) || card === "fact" || card === "tarelochnitsa";
      for (let i = 0; i < hits; i += 1) {
        if (st.lightning) lightningDamage(raw);
        else dealBossDamage(
          raw,
          pierce,
          true,
          Boolean(st.crit_if_no_shield && boss.block === 0),
          Number(st.crit || 0),
        );
      }
    }
    if (card === "steal_plates") {
      const stolen = boss.block;
      boss.block = 0;
      hero.block += stolen;
    }
    if (card === "fact" && Number(st.hp_pct) > 0 && boss.hp <= boss.max_hp * Number(st.hp_pct)) {
      hero.crit_next = Math.max(hero.crit_next, Number(st.crit_next || 0.6));
    }
  }

  if (boss.hp <= 0) result = { supported: true, winner: "hero", turns: state.turns, damage: state.damage, hero_hp: hero.hp, boss_hp: boss.hp, log: state.log };
  else if (hero.hp <= 0) result = { supported: true, winner: "boss", turns: state.turns, damage: state.damage, hero_hp: hero.hp, boss_hp: boss.hp, log: state.log };
  else result = { supported: false, reason: "battle_not_finished", winner: "none", turns: state.turns, damage: state.damage, hero_hp: hero.hp, boss_hp: boss.hp, log: state.log };
  return result;
}

export function compareBattleClaim(
  result: CombatResult,
  claim: { damage?: number; battle_damage?: number; turns?: number; battle_turns?: number; won?: boolean },
): { ok: boolean; reason?: string } {
  if (!result.supported) return { ok: false, reason: result.reason || "unsupported" };
  // `damage` is cumulative for the run; `battle_damage` is this battle only.
  const damage = claim.battle_damage != null ? int(claim.battle_damage) : int(claim.damage);
  const turns = claim.battle_turns != null ? int(claim.battle_turns) : int(claim.turns);
  const won = Boolean(claim.won);
  if (damage !== result.damage) return { ok: false, reason: "damage_mismatch" };
  // The client starts at battleTurn 1 and increments after an end turn, while
  // the reducer counts completed end turns (0-based).
  if (turns !== result.turns + 1) return { ok: false, reason: "turns_mismatch" };
  if (won !== (result.winner === "hero")) return { ok: false, reason: "winner_mismatch" };
  return { ok: true };
}
