import { baseGameConfig } from "../game/config";
import { COMBAT_BOSS_COVERAGE } from "./coverage";

// Deterministic reducer for the first server-side battle slice. It deliberately
// supports only a closed set of simple effects; callers must treat every other
// card/boss as unsupported rather than guess at client behavior.

export type CombatAction =
  | { type: "play"; card: string; target_summon_id?: string }
  | { type: "end" }
  | { type: "ult" }
  | { type: "ally"; ally: string; skill: string }
  | { type: "swap"; hero?: string };

export interface CombatBossMove {
  id?: string;
  dmg?: number;
  block?: number;
  type?: string;
  self_dmg?: number;
  poison?: number;
  burn?: number;
  weak?: number;
  vuln?: number;
  hits?: number;
  atk_up?: number;
  heal?: number;
  tax?: number;
  drain?: number;
  frost?: number;
  summon?: {
    id: string;
    name?: string;
    atk?: number;
    hp?: number;
    max_hp?: number;
    tags?: string[] | Record<string, unknown> | null;
    value?: number;
    deathrattle_dmg?: number;
  } | null;
  no_stack?: boolean;
}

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
    crit_chance_bonus?: number;
    crit_dmg_bonus?: number;
    frost_turns?: number;
    evade_turns?: number;
    block_retain_next?: number;
    bonus_energy_next?: number;
    debuff_immune_turns?: number;
    reflect_pct?: number;
    atk_transfer?: number;
    skip_enemy_turn?: number;
    hero_dmg_buff_pct?: number;
    hero_dmg_buff_turns?: number;
    pohuism?: number;
    card_tax?: number;
    hand_penalty_next?: number;
    energy_penalty_next?: number;
  };
  boss: {
    id: string;
    name?: string;
    hp: number;
    max_hp: number;
    block: number;
    atk: number;
    atk_bonus?: number;
    temp_atk_bonus?: number;
    frost_turns?: number;
    penalty?: number;
    evade_turns?: number;
    rating?: number;
    stage?: number;
    is_creep?: boolean;
    fine_turns?: number;
    fine_pct?: number;
    fine_heal?: number;
    stun_resist?: number;
    moves: CombatBossMove[];
    phase2?: {
      threshold: number;
      shield?: number;
      reflect?: number;
      atk_up?: number;
      extra_hit?: boolean;
      regen_shield?: number;
      passive_burn?: number;
      anti_crit?: number;
      rage_drain?: number;
      shield_steal?: number;
      pierce_all?: boolean;
      auto_evade?: boolean;
      rage_gift?: number;
      cleanse_poison?: number;
      summon_every?: number;
      summons?: Array<{
        id: string;
        name?: string;
        atk?: number;
        hp?: number;
        max_hp?: number;
        tags?: string[] | Record<string, unknown> | null;
        value?: number;
        deathrattle_dmg?: number;
      }>;
      summon?: {
        id: string;
        name?: string;
        atk?: number;
        hp?: number;
        max_hp?: number;
        tags?: string[] | Record<string, unknown> | null;
        value?: number;
        deathrattle_dmg?: number;
      } | null;
      extra_move?: CombatBossMove | null;
    } | null;
    mechanic?: { id?: string; val?: number; no_respawn?: boolean } | null;
  };
  deck: string[];
  hand: string[];
  draw_pile: string[];
  discard_pile: string[];
  card_levels: Record<string, number>;
  items?: string[];
  /** Remaining card cooldowns at the start of the encounter. */
  cooldowns?: Record<string, number>;
  /** Remaining ally cooldowns at the start of the encounter. */
  ally_cd?: Record<string, number>;
  enemy_summons?: Array<{
    id: string;
    name?: string;
    atk?: number;
    hp?: number;
    max_hp?: number;
    tags?: string[] | Record<string, unknown> | null;
    value?: number;
    deathrattle_dmg?: number;
  }>;
  start_summons?: Array<{
    id: string;
    name?: string;
    atk?: number;
    hp?: number;
    max_hp?: number;
    tags?: string[] | Record<string, unknown> | null;
    value?: number;
    deathrattle_dmg?: number;
  }>;
  last_played?: string | null;
  ally_levels?: Record<string, number>;
  ally_charge?: Record<string, number>;
  ally_sympathy_mult?: Record<string, number>;
  ally_sympathy_tier?: Record<string, number>;
  solo_mode?: boolean;
  team_roster?: string[];
  act_id?: string;
  run_reward_cards?: string[];
  hardmode_tier?: number;
  secret_boss_id?: string;
  tutorial?: boolean;
  /** Server-derived talent stats. Never trusted from the client verbatim. */
  talents?: Record<string, number>;
}

export interface CombatActionRecord {
  action: CombatAction;
  rolls: number[];
  has_rolls?: boolean;
  tutorial?: boolean;
}

interface CombatSummon {
  id: string;
  name: string;
  atk: number;
  hp: number;
  max_hp: number;
  tags: string[];
  value: number;
  deathrattle_dmg: number;
}

export interface CombatSnapshot {
  hero: Record<string, unknown>;
  boss: Record<string, unknown>;
  hand: string[];
  draw_pile: string[];
  discard_pile: string[];
  card_levels: Record<string, number>;
  items: string[];
  cooldowns: Record<string, number>;
  allies?: Record<string, { cd: number; uses: number; ultReady: boolean }>;
  summons: Array<Record<string, unknown>>;
  enemy_summons: Array<Record<string, unknown>>;
  turns: number;
  damage: number;
  blocked: number;
  last_played: string;
  act_id?: string;
  secret_boss_id?: string;
  super_stage?: number;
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
  snapshot?: CombatSnapshot;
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

const CONFIG = baseGameConfig();
const CARD_CACHE = new Map<string, Record<string, any>>();
for (const [id, def] of Object.entries((CONFIG.cards || {}) as Record<string, any>)) {
  CARD_CACHE.set(id, def);
}
const HERO_CACHE = new Map<string, Record<string, any>>();
for (const [id, hero] of Object.entries((CONFIG.heroes || {}) as Record<string, any>)) {
  HERO_CACHE.set(id, hero);
  for (const card of (hero.unique_cards || []) as Record<string, any>[]) {
    if (card?.id) CARD_CACHE.set(String(card.id), card);
  }
}
const ALLY_CACHE = new Map<string, Record<string, any>>();
for (const [id, ally] of Object.entries((CONFIG.allies || {}) as Record<string, any>)) {
  ALLY_CACHE.set(id, ally);
}
const SYNERGY_PAIRS = Array.isArray(CONFIG.synergies) ? CONFIG.synergies as Array<Record<string, any>> : [];
const SYNERGY_CATEGORY: Record<string, string> = {
  toxic: "toxic",
  control: "toxic",
  debuff: "toxic",
  attack: "attack",
  defense: "guard",
  guard: "guard",
  support: "guard",
  heal: "guard",
  tactic: "combo",
  skill: "combo",
  summon: "combo",
};
const SUPPORTED_ITEM_KEYS = new Set([
  "block_per_turn", "burn_bonus", "burn_persist", "cd_reduce_high", "crit_bonus",
  "crit_dmg_bonus", "crit_heal", "energy_every_3", "heal_bonus", "poison_bonus",
  "summon_death_energy", "summon_stats", "thorns_while_block",
]);
const ITEM_CACHE = new Map<string, Record<string, any>>();
for (const item of (CONFIG.items || []) as Array<Record<string, any>>) {
  if (item?.id) ITEM_CACHE.set(String(item.id), item);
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

export function combatItemSupport(id: string): { supported: boolean; reason?: string } {
  const def = ITEM_CACHE.get(String(id || ""));
  if (!def) return { supported: false, reason: "unknown_item" };
  const effects = def.effects && typeof def.effects === "object" ? def.effects as Record<string, unknown> : {};
  const unsupported = Object.keys(effects).filter((key) => !SUPPORTED_ITEM_KEYS.has(key));
  return unsupported.length
    ? { supported: false, reason: `effect_not_supported:${unsupported.sort().join(",")}` }
    : { supported: true };
}

function itemNumber(items: string[], key: string): number {
  let total = 0;
  for (const id of items) {
    const effects = ITEM_CACHE.get(id)?.effects as Record<string, unknown> | undefined;
    const value = Number(effects?.[key]);
    if (Number.isFinite(value)) total += value;
  }
  return total;
}

function itemSummonStats(items: string[]): { atk: number; hp: number } {
  let atk = 0;
  let hp = 0;
  for (const id of items) {
    const stats = (ITEM_CACHE.get(id)?.effects as Record<string, any> | undefined)?.summon_stats;
    if (stats && typeof stats === "object") {
      atk += Number(stats.atk) || 0;
      hp += Number(stats.hp) || 0;
    }
  }
  return { atk, hp };
}

function tagList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((tag) => String(tag)).filter(Boolean).slice(0, 8);
  if (raw && typeof raw === "object") {
    return Object.entries(raw as Record<string, unknown>)
      .filter(([, value]) => Boolean(value))
      .map(([tag]) => tag)
      .slice(0, 8);
  }
  return [];
}

export function combatCardSupport(id: string, level = 1): { supported: boolean; reason?: string } {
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
  const key = String(id || "");
  if (!HERO_CACHE.has(key)) return { supported: false, reason: "hero_not_supported" };
  if (!HERO_CACHE.get(key)?.ult) return { supported: false, reason: "hero_ult_missing" };
  return { supported: true };
}

export function combatAllySupport(id: string): { supported: boolean; reason?: string } {
  const ally = ALLY_CACHE.get(String(id || ""));
  if (!ally) return { supported: false, reason: "ally_not_supported" };
  if (!Array.isArray(ally.skills) || !ally.skills.length || !ally.ult) {
    return { supported: false, reason: "ally_kit_incomplete" };
  }
  return { supported: true };
}

export function combatBossSupport(id: string): { supported: boolean; reason?: string } {
  return COMBAT_BOSS_COVERAGE[String(id || "")] === "simulated"
    ? { supported: true }
    : { supported: false, reason: "boss_not_supported" };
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
}, count: number, rng: () => number): string[] {
  const drawn: string[] = [];
  for (let i = 0; i < count; i += 1) {
    if (state.hand.length >= 6) break;
    if (!state.draw_pile.length) {
      if (!state.discard_pile.length) break;
      state.draw_pile = shuffle(state.discard_pile, rng);
      state.discard_pile = [];
    }
    const card = state.draw_pile.pop();
    if (card) {
      state.hand.push(card);
      drawn.push(card);
    }
  }
  return drawn;
}

export function simulateBattle(
  setup: CombatSetup,
  actions: CombatActionRecord[],
  options: { trustedRng?: boolean; difficulty?: number } = {},
): CombatResult {
  const heroId = String(setup.hero.id || "tanya");
  const tutorial = Boolean(setup.tutorial);
  const difficulty = Math.max(0, Math.min(10, int(options.difficulty, 0)));
  const talents = setup.talents || {};
  const talent = (key: string): number => {
    const value = Number(talents[key]);
    return Number.isFinite(value) ? value : 0;
  };
  const hardmode = {
    atkGrowth: difficulty >= 1,
    handPunish: difficulty >= 2 ? 4 : 0,
    thorns: difficulty >= 3 ? 3 : 0,
    critResist: difficulty >= 3 ? 0.1 : 0,
    dotFast: difficulty >= 3 ? 0.35 : 0,
    dotShrug: 0,
    regen: difficulty >= 4 ? 4 : 0,
    summon: difficulty >= 5,
    stunResist: difficulty >= 3 ? 0.25 : 0,
    energyDrain: 0,
    enrage: difficulty >= 5 ? 0.3 : 0,
  };
  let currentTutorial = tutorial;
  const hero = {
    id: heroId,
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
    crit_chance_bonus: Math.max(0, Number(setup.hero.crit_chance_bonus || 0)),
    crit_dmg_bonus: Math.max(0, Number(setup.hero.crit_dmg_bonus || 0)),
    frost_turns: Math.max(0, int(setup.hero.frost_turns)),
    evade_turns: Math.max(0, int(setup.hero.evade_turns)),
    block_retain_next: Math.max(0, int(setup.hero.block_retain_next)),
    bonus_energy_next: Math.max(0, int(setup.hero.bonus_energy_next)),
    debuff_immune_turns: Math.max(0, int(setup.hero.debuff_immune_turns)),
    reflect_pct: Math.max(0, Number(setup.hero.reflect_pct || 0)),
    atk_transfer: Math.max(0, int(setup.hero.atk_transfer)),
    skip_enemy_turn: Math.max(0, int(setup.hero.skip_enemy_turn)),
    hero_dmg_buff_pct: Math.max(0, Number(setup.hero.hero_dmg_buff_pct || 0)),
    hero_dmg_buff_turns: Math.max(0, int(setup.hero.hero_dmg_buff_turns)),
    pohuism: Math.max(0, int(setup.hero.pohuism)),
    card_tax: Math.max(0, int(setup.hero.card_tax)),
    hand_penalty_next: Math.max(0, int(setup.hero.hand_penalty_next)),
    energy_penalty_next: Math.max(0, int(setup.hero.energy_penalty_next)),
    depression_turns: 0,
    heal_cut: false,
    poison: 0,
    burn: 0,
    burn_turns: 0,
    weak_turns: 0,
    vuln_turns: 0,
    passive_used: false,
    reflect_turns: 0,
    revive_charge: false,
    team_damage_reduction_next: 0,
    berserk_ready: false,
  };
  const boss = {
    id: String(setup.boss.id || "boss"),
    name: String(setup.boss.name || setup.boss.id || "boss"),
    hp: Math.max(0, int(setup.boss.hp)),
    max_hp: Math.max(1, int(setup.boss.max_hp)),
    block: Math.max(0, int(setup.boss.block)),
    atk: Math.max(0, int(setup.boss.atk)),
    atk_bonus: int(setup.boss.atk_bonus),
    temp_atk_bonus: int(setup.boss.temp_atk_bonus),
    frost_turns: Math.max(0, int(setup.boss.frost_turns)),
    penalty: Math.max(0, int(setup.boss.penalty)),
    evade_turns: Math.max(0, int(setup.boss.evade_turns)),
    rating: Math.max(0, int(setup.boss.rating)),
    stage: Math.max(0, int(setup.boss.stage)),
    is_creep: Boolean(setup.boss.is_creep),
    fine_turns: Math.max(0, int(setup.boss.fine_turns)),
    fine_pct: Math.max(0, Number(setup.boss.fine_pct || 0.05)),
    fine_heal: Math.max(0, int(setup.boss.fine_heal, 3)),
    stun_resist: Math.min(1, Math.max(0, Number(setup.boss.stun_resist || 0) + (difficulty >= 3 ? 0.25 : 0))),
    moves: Array.isArray(setup.boss.moves) && setup.boss.moves.length
      ? setup.boss.moves.map((m: Record<string, any>) => ({ ...m }))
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
    poison_on_hit_used: false,
    buff_ban_turns: 0,
    mechanic: setup.boss.mechanic || null,
  };
  const state = {
    hand: setup.hand.slice(0, 10),
    draw_pile: setup.draw_pile.slice(),
    discard_pile: setup.discard_pile.slice(),
    card_levels: setup.card_levels || {},
    items: setup.items || [],
    summons: [] as CombatSummon[],
    enemy_summons: (() => {
      const initial = new Map<string, NonNullable<CombatSetup["start_summons"]>[number]>();
      for (const summon of setup.start_summons || []) {
        if (summon?.id) initial.set(String(summon.id), summon);
      }
      for (const summon of setup.enemy_summons || []) {
        if (summon?.id) initial.set(String(summon.id), summon);
      }
      return [...initial.values()].slice(0, 2).map((summon) => {
        const hp = Math.max(0, int(summon.hp));
        return {
          id: String(summon.id || ""),
          name: String(summon.name || summon.id || ""),
          atk: Math.max(0, int(summon.atk)),
          hp,
          max_hp: Math.max(hp, int(summon.max_hp, hp)),
          tags: tagList(summon.tags),
          value: int(summon.value),
          deathrattle_dmg: Math.max(0, int(summon.deathrattle_dmg)),
          stun_turns: 0,
        };
      });
    })(),
    cooldowns: Object.fromEntries(
      Object.entries(setup.cooldowns || {})
        .map(([id, value]) => [id, Math.max(0, Math.min(20, int(value)))])
        .filter(([id, value]) => CARD_CACHE.has(String(id)) && Number(value) > 0),
    ) as Record<string, number>,
    allies: Object.fromEntries(Object.keys(setup.ally_levels || {}).map((id) => [
      id,
      {
        cd: Math.max(0, Math.min(20, int(setup.ally_cd?.[id]))),
        uses: 0,
        ultReady: false,
        charge: Math.max(0, Math.min(3, int((setup as Record<string, any>).ally_charge?.[id]))),
        unavailable_turns: Math.max(0, int((setup as Record<string, any>).ally_unavailable?.[id])),
        incapacitated: Boolean((setup as Record<string, any>).ally_incapacitated?.[id]),
      },
    ])) as Record<string, { cd: number; uses: number; ultReady: boolean; charge: number; unavailable_turns: number; incapacitated: boolean }>,
    target_summon_id: "",
    turns: 0,
    damage: 0,
    blocked: 0,
    log: [] as Array<{ t: number; d: number; hp: number; e: number }>,
    last_played: String(setup.last_played || ""),
    synergy: { toxic: 0, attack: 0, guard: 0, combo: 0 } as Record<string, number>,
    cost_mods: {} as Record<string, number>,
    cost2_used: false,
    first_hit_used: false,
  };
  if (hardmode.summon && !state.enemy_summons.some((summon) => summon.id === "hm_shestyorka")) {
    state.enemy_summons.push({
      id: "hm_shestyorka",
      name: "Шестёрка с района",
      atk: 3,
      hp: 10,
      max_hp: 10,
      tags: ["taunt"],
      value: 0,
      deathrattle_dmg: 0,
      stun_turns: 0,
    });
  }
  const rng = mulberry32(setup.seed);
  let actionIndex = 0;
  let lastTurnDamage = 0;
  let currentRolls: number[] = [];
  let currentHasRolls = false;
  let rollIndex = 0;
  let rollError = false;

  const roll = (): number => {
    if (!currentHasRolls) return rng();
    if (rollIndex >= currentRolls.length) {
      rollError = true;
      return 0;
    }
    return currentRolls[rollIndex++];
  };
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

  if (state.items.some((id) => !combatItemSupport(id).supported)) return unsupported("items_not_supported");
  if (!HERO_CACHE.has(heroId)) return unsupported("hero_not_supported");
  if (!combatBossSupport(boss.id).supported) return unsupported("boss_not_supported");

  const buildHm5PatternMove = (bossId: string, phase: 1 | 2, baseDmg: number): Record<string, any> => {
    const id = phase === 1 ? "hm5_phase1_press" : "hm5_phase2_frenzy";
    const d = Math.max(8, int(baseDmg, 12));
    if (bossId.startsWith("liza_ex_")) {
      return phase === 1
        ? { id, name: "Архивный отжим +5", type: "steal_block_hit", dmg: Math.max(10, Math.round(d * 0.9)), poison: 2, block: 8 }
        : { id, name: "Хор бывших +5", type: "multi", hits: 2, dmg: Math.max(7, Math.round(d * 0.7)), burn: 2, block: 10 };
    }
    if (bossId.startsWith("rita_")) {
      return phase === 1
        ? { id, name: "Счёт за алименты +5", type: "tax", dmg: Math.max(10, Math.round(d * 0.9)), tax: 1, block: 10 }
        : { id, name: "Созвон без перерыва +5", type: "choke", dmg: Math.max(12, Math.round(d * 1.1)), drain: 1, weak: 1 };
    }
    if (bossId.startsWith("act4_")) {
      return phase === 1
        ? { id, name: "Дымный пробой +5", type: "pierce", dmg: Math.max(10, Math.round(d * 0.85)), burn: 3 }
        : { id, name: "Тень Дым'ОК +5", type: "drain", dmg: Math.max(12, Math.round(d * 1.15)), heal: 18, vuln: 1 };
    }
    if (bossId === "super_ex") {
      return phase === 1
        ? { id, name: "Хтонический срыв +5", type: "lightning", dmg: Math.max(11, Math.round(d * 0.9)), frost: 1 }
        : { id, name: "Форма В: Без тормозов", type: "multi", hits: 3, dmg: Math.max(7, Math.round(d * 0.55)), poison: 2, burn: 2, block: 14 };
    }
    if (bossId === "vanya" || bossId === "vova" || bossId === "egor") {
      return phase === 1
        ? { id, name: "Душный зажим +5", type: "choke", dmg: Math.max(9, Math.round(d * 0.9)), drain: 1 }
        : { id, name: "Двойной наезд +5", type: "multi", hits: 2, dmg: Math.max(7, Math.round(d * 0.7)), vuln: 1 };
    }
    if (bossId === "denis" || bossId === "vlad1" || bossId === "tolya") {
      return phase === 1
        ? { id, name: "Срез защиты +5", type: "steal_block_hit", dmg: Math.max(10, Math.round(d * 0.9)), poison: 2 }
        : { id, name: "Выкачка сил +5", type: "drain", dmg: Math.max(11, Math.round(d * 1.1)), heal: 14, weak: 1 };
    }
    if (bossId === "vlad2" || bossId === "nikita" || bossId === "kidala_bilety") {
      return phase === 1
        ? { id, name: "Налог на ход +5", type: "tax", dmg: Math.max(10, Math.round(d * 0.9)), tax: 1, burn: 2 }
        : { id, name: "Пробитие схемы +5", type: "pierce", dmg: Math.max(11, Math.round(d * 1.05)), frost: 1, block: 10 };
    }
    if (bossId === "alena_ploskogubcy" || bossId === "arina_vozvrat" || bossId === "pyatiletnyaya") {
      return phase === 1
        ? { id, name: "Тяжёлый груз +5", type: "debuff_depress", dmg: Math.max(10, Math.round(d * 0.95)), block: 10 }
        : { id, name: "Разряд финала +5", type: "lightning", dmg: Math.max(12, Math.round(d * 1.15)), weak: 1, vuln: 1, block: 12 };
    }
    return phase === 1
      ? { id, name: "Накат +5", type: "attack_debuff", dmg: Math.max(10, Math.round(d * 0.9)), vuln: 1, block: 8 }
      : { id, name: "Пиздец без тормозов", type: "attack_debuff", dmg: Math.max(12, Math.round(d * 1.25)), weak: 1, block: 12 };
  };
  if (difficulty >= 1 && !boss.is_creep && boss.moves.length >= 1 && !boss.moves.some((m: Record<string, any>) => m.id === "hm1_elite_move")) {
    boss.moves.push({
      id: "hm1_elite_move",
      name: "Элитный нажим",
      type: "attack_debuff",
      dmg: Math.max(8, Math.round((Number(boss.moves[0]?.dmg) || int(boss.atk) || 10) * 0.9)),
      weak: 1,
      block: 6,
    });
  }
  if (difficulty >= 3 && boss.is_creep) {
    boss.atk_bonus += 2;
    boss.block += 6;
  }
  if (difficulty >= 5 && !boss.is_creep && boss.moves.length >= 2) {
    boss.moves = boss.moves.map((m: Record<string, any>, idx: number) => (
      idx === 1 && Number(m.dmg) > 0
        ? { ...m, dmg: Math.round(Number(m.dmg) * 1.15), block: Math.max(8, int(m.block)) }
        : m
    ));
    if (!boss.moves.some((m: Record<string, any>) => m.id === "hm5_phase1_press")) {
      boss.moves = [boss.moves[0], buildHm5PatternMove(boss.id, 1, Number(boss.moves[0]?.dmg) || int(boss.atk) || 12)];
    }
  }
  const sState = state as Record<string, any>;
  if (boss.id === "super_ex") sState.super_stage = 1;
  const swapHeroUniqueCards = (oldHeroId: string, nextHeroId: string) => {
    const oldUniques = ((HERO_CACHE.get(oldHeroId)?.unique_cards) || []).map((u: any) => String(u?.id || "")).filter(Boolean);
    const newUniques = ((HERO_CACHE.get(nextHeroId)?.unique_cards) || []).map((u: any) => String(u?.id || "")).filter(Boolean);
    if (!oldUniques.length || !newUniques.length) return;
    const mapCard = (cid: string) => {
      const idx = oldUniques.indexOf(cid);
      if (idx < 0) return cid;
      const mapped = newUniques[idx] || newUniques[0] || cid;
      if (mapped !== cid) {
        state.card_levels[mapped] = Math.max(int(state.card_levels[mapped], 1), int(state.card_levels[cid], 1));
      }
      return mapped;
    };
    state.hand = state.hand.map(mapCard);
    state.draw_pile = state.draw_pile.map(mapCard);
    state.discard_pile = state.discard_pile.map(mapCard);
  };
  const rotateTeamHero = (markInjured: boolean, targetHeroId?: string): boolean => {
    const rawRoster = (setup as Record<string, any>).team_roster;
    if (!Array.isArray(rawRoster) || rawRoster.length < 2) return false;
    const roster = rawRoster.map(String);
    const injured: string[] = Array.isArray(sState.injured_heroes) ? sState.injured_heroes : [];
    if (markInjured && !injured.includes(hero.id)) injured.push(hero.id);
    sState.injured_heroes = injured;
    const idx = roster.indexOf(hero.id);
    const nextHero = targetHeroId
      ? (roster.includes(targetHeroId) && targetHeroId !== hero.id && !injured.includes(targetHeroId) ? targetHeroId : undefined)
      : (roster.find((hid, i) => i > idx && !injured.includes(hid))
        || roster.find((hid) => hid !== hero.id && !injured.includes(hid)));
    if (!nextHero) return false;
    const prevHero = hero.id;
    const nextCfg = HERO_CACHE.get(nextHero);
    hero.id = nextHero;
    if (nextCfg?.max_hp || nextCfg?.base_hp) hero.max_hp = Math.max(60, int(nextCfg.max_hp || nextCfg.base_hp));
    if (nextCfg?.energy_per_turn || nextCfg?.energy) hero.energy_per_turn = Math.max(3, int(nextCfg.energy_per_turn || nextCfg.energy));
    hero.hp = Math.max(1, Math.round(hero.max_hp * (markInjured ? 0.75 : 0.85)));
    hero.rage = 0;
    if (markInjured) hero.block = 0;
    hero.energy = Math.max(hero.energy, hero.energy_per_turn);
    swapHeroUniqueCards(prevHero, nextHero);
    if (state.allies[nextHero]) delete state.allies[nextHero];
    if (!markInjured && prevHero && prevHero !== nextHero && !state.allies[prevHero]) {
      state.allies[prevHero] = { cd: 0, uses: 0, charge: 0, ultReady: false, unavailable_turns: 0, incapacitated: false };
    }
    return true;
  };
  const triggerPhase2 = () => {
    if (boss.id === "super_ex" && boss.hp > 0) {
      const curStage = Number(sState.super_stage || 1);
      const pct = boss.hp / Math.max(1, boss.max_hp);
      const nextStage = pct <= 0.25 ? 4 : pct <= 0.5 ? 3 : pct <= 0.75 ? 2 : 1;
      if (nextStage > curStage) {
        sState.super_stage = nextStage;
        const shields = [0, 0, 12, 20, 28];
        const atks = [0, 0, 2, 3, 4];
        if (boss.buff_ban_turns <= 0) {
          boss.block += shields[nextStage] || 16;
          boss.atk_bonus += atks[nextStage] || 2;
        }
        if (nextStage >= 3) hero.burn = Math.max(hero.burn, 1), hero.burn_turns = Math.max(hero.burn_turns, 1);
        rotateTeamHero(false);
      }
    }
    if (!boss.phase2 || boss.phase2_done) return;
    if (boss.hp > boss.max_hp * Number(boss.phase2.threshold || 0.5)) return;
    boss.phase2_done = true;
    if (boss.id === "act4_common_entity" && boss.hp > 0) rotateTeamHero(false);
    if (boss.buff_ban_turns <= 0) {
      boss.block += Math.max(0, int(boss.phase2.shield)) + (difficulty >= 5 ? 10 : 0);
      boss.atk_bonus += Math.max(0, int(boss.phase2.atk_up));
    }
    if (difficulty >= 5) {
      for (const m of boss.moves) {
        if (Number(m.dmg) > 0) m.dmg = Math.round(Number(m.dmg) * 1.2);
      }
      if (!boss.is_creep && boss.moves.length >= 2 && !boss.moves.some((m: Record<string, any>) => m.id === "hm5_phase2_frenzy")) {
        const p1Move = boss.moves.find((m: Record<string, any>) => m.id === "hm5_phase1_press") || boss.moves[0];
        boss.moves = [p1Move, buildHm5PatternMove(boss.id, 2, Number(boss.atk) || int(boss.moves[0]?.dmg) || 14)];
      }
    }
    boss.reflect = Math.max(boss.reflect, int(boss.phase2.reflect));
    if (Number(boss.phase2.rage_gift) > 0) {
      hero.rage = Math.min(100, hero.rage + int(boss.phase2.rage_gift));
    }
    if (boss.phase2.summon) spawnEnemySummon(boss.phase2.summon);
    if (Array.isArray(boss.phase2.summons)) {
      for (const summon of boss.phase2.summons) spawnEnemySummon(summon);
    }
    const extra = boss.phase2.extra_move;
    if (extra && typeof extra === "object" && !boss.moves.some((move) => move.id && move.id === extra.id)) {
      boss.moves.push(extra);
    }
  };

  const gainHeroBlock = (amount: number) => {
    const value = Math.max(0, Math.round(amount * (1 + talent("block_pct") + talent("block_mult"))));
    if (value > 0) hero.block += value;
    return value;
  };

  const healHero = (amount: number) => {
    let value = Math.max(0, Math.round(amount));
    if (hero.heal_cut) value = Math.floor(value * 0.5);
    if (hero.frost_turns > 0) value = Math.floor(value * 0.5);
    if (value > 0 && boss.mechanic?.id === "anti_heal") {
      value = Math.max(1, Math.floor(value * (1 - Number(boss.mechanic.val || 0.3))));
    }
    value = Math.round(value * (1 + talent("heal_pct") + itemNumber(state.items, "heal_bonus")));
    hero.heal_cut = false;
    const before = hero.hp;
    hero.hp = Math.min(hero.max_hp, hero.hp + value);
    const overheal = Math.max(0, value - (hero.hp - before));
    const overhealPct = talent("overheal_to_block");
    if (overheal > 0 && overhealPct > 0) gainHeroBlock(Math.round(overheal * overhealPct));
    return hero.hp - before;
  };

  const takeHeroDamage = (raw: number, addBossAtk = true, pierce = false, pierceHalf = false) => {
    let dmg = Math.max(0, int(raw) + (addBossAtk ? boss.atk_bonus + boss.temp_atk_bonus : 0));
    if (boss.weak_turns > 0) dmg = Math.round(dmg * 0.65);
    if (boss.frost_turns > 0) dmg = Math.round(dmg * 0.75);
    if (hero.vuln_turns > 0) dmg = Math.round(dmg * 1.35);
    if (hero.team_damage_reduction_next > 0) {
      dmg = Math.round(dmg * (1 - Math.min(1, hero.team_damage_reduction_next)));
    }
    if (dmg > 0 && hero.evade_turns > 0 && roll() < 0.7) dmg = 0;
    if (dmg > 0 && talent("evade_chance") > 0 && roll() < Math.min(1, talent("evade_chance"))) dmg = 0;

    const taunt = state.summons.find((summon) => summon.hp > 0 && summonTag(summon, "taunt"));
    if (taunt && dmg > 0) {
      taunt.hp -= dmg;
      if (taunt.value > 0 && boss.hp > 0) dealBossDamage(taunt.value, false, false);
      if (taunt.hp <= 0) summonDeath(taunt);
      return 0;
    }

    if (dmg > 0 && talent("first_hit_reduce") > 0 && !state.first_hit_used) {
      state.first_hit_used = true;
      dmg = Math.round(dmg * Math.max(0, 1 - Math.min(1, talent("first_hit_reduce"))));
    }

    // The client only reflects a hit that actually reaches the hero; a taunt
    // intercepts it before reflection and shield absorption.
    if (dmg > 0 && hero.reflect_pct > 0) {
      dealBossDamage(Math.max(1, Math.round(dmg * hero.reflect_pct)), true, false);
    }

    if (!pierce) {
      let shieldKeep = 1;
      if (boss.mechanic?.id === "pierce_30") shieldKeep = 0.7;
      if (boss.mechanic?.id === "pierce_25") shieldKeep = 0.75;
      if (boss.phase2_done && boss.phase2?.pierce_all && boss.weak_turns === 0) {
        shieldKeep = Math.min(shieldKeep, 0.5);
      }
      const available = pierceHalf ? Math.floor(hero.block / 2) : hero.block;
      const absorbed = Math.min(Math.floor(available * shieldKeep), dmg);
      hero.block -= absorbed;
      dmg -= absorbed;
    }
    hero.hp = Math.max(0, hero.hp - dmg);
    if (hero.hp <= 0 && hero.revive_charge) {
      hero.revive_charge = false;
      hero.hp = Math.max(1, Math.round(hero.max_hp * 0.5));
    }
    if (hero.hp <= 0) {
      rotateTeamHero(true);
    }
    if (dmg > 0) {
      hero.rage = Math.min(100, hero.rage + Math.round(Math.min(25, Math.ceil(dmg * 1.2)) * (1 + talent("rage_mult"))));
      if (boss.mechanic?.id === "rage_drain_hit") {
        hero.rage = Math.max(0, hero.rage - Math.max(0, int(boss.mechanic.val, 8)));
      }
    }
    const itemThorns = itemNumber(state.items, "thorns_while_block");
    if (dmg > 0 && hero.block > 0 && itemThorns > 0 && boss.hp > 0) {
      dealBossDamage(itemThorns, true, false);
    }
    const talentThorns = talent("thorns");
    if (dmg > 0 && talentThorns > 0 && boss.hp > 0) {
      dealBossDamage(Math.round(talentThorns), true, false);
    }

    // Liza's low-HP passive fires once after damage, as in the client.
    if (hero.id === "liza" && hero.hp > 0 && hero.hp <= 26 && !hero.passive_used) {
      hero.passive_used = true;
      healHero(12);
      hero.energy += 1;
    }
    return dmg;
  };

  const dealBossDamage = (raw: number, pierce: boolean, canCrit: boolean, guaranteedCrit = false, critBonus = 0, direct = canCrit): number => {
    if (boss.hp <= 0) return 0;
    let dmg = Math.max(0, Math.round(raw));
    if (!dmg) return 0;
    const taunt = state.enemy_summons.find((summon) => summon.hp > 0 && summonTag(summon, "taunt"));
    if (taunt) {
      taunt.hp = Math.max(0, taunt.hp - Math.min(taunt.hp, dmg));
      if (taunt.hp <= 0) {
        state.enemy_summons.splice(state.enemy_summons.indexOf(taunt), 1);
      }
      return 0;
    }
    if (direct && state.target_summon_id) {
      const targetIdx = state.enemy_summons.findIndex((s) => s.hp > 0 && s.id === state.target_summon_id);
      if (targetIdx >= 0) {
        const target = state.enemy_summons[targetIdx];
        target.hp = Math.max(0, target.hp - Math.min(target.hp, dmg));
        if (target.hp <= 0) {
          state.enemy_summons.splice(targetIdx, 1);
          state.target_summon_id = "";
        }
        return 0;
      }
    }
    if (direct) {
      if (hero.weak_turns > 0) dmg = Math.max(1, Math.round(dmg * 0.65));
      dmg += hero.atk_transfer;
      const talentAtk = talent("atk_pct")
        + talent("combo_atk_pct") * Math.max(0, hero.combo - 1);
      if (talentAtk) dmg = Math.round(dmg * (1 + talentAtk));
      if (boss.stun_turns > 0 && talent("stunned_bonus_dmg")) {
        dmg = Math.round(dmg * (1 + talent("stunned_bonus_dmg")));
      }
      if (boss.block <= 0 && talent("strip_bonus_dmg")) {
        dmg = Math.round(dmg * (1 + talent("strip_bonus_dmg")));
      }
      if (hero.hp <= hero.max_hp * 0.6 && talent("low_hp_atk_pct")) {
        dmg = Math.round(dmg * (1 + talent("low_hp_atk_pct")));
      }
      if (hero.combo > 1) dmg = Math.round(dmg * (1 + Math.min(0.2, (hero.combo - 1) * 0.05)));
      if (hero.berserk_ready) dmg = Math.round(dmg * 1.3);
      if (hero.frost_turns > 0) dmg = Math.round(dmg * 0.75);
      if (hero.depression_turns > 0) dmg = Math.round(dmg * 0.75);
      if (hero.hero_dmg_buff_turns > 0) dmg = Math.round(dmg * (1 + hero.hero_dmg_buff_pct));
    }
    if (boss.vuln_turns > 0) dmg = Math.round(dmg * (1.35 + talent("vuln_bonus_dmg")));
    if (bossIsDebuffed() && talent("debuff_dmg_pct")) {
      dmg = Math.round(dmg * (1 + talent("debuff_dmg_pct")));
    }
    if (direct && boss.evade_turns > 0) dmg = Math.round(dmg * 0.6);
    if (direct) {
      const shieldSummon = state.enemy_summons.find((summon) => summon.hp > 0 && summonTag(summon, "dmg_shield"));
      const shieldPct = shieldSummon ? Math.min(1, Math.max(0, Number(shieldSummon.value) || 0.4)) : 0;
      if (shieldPct > 0) dmg = Math.max(1, Math.round(dmg * (1 - shieldPct)));
    }
    const critChance = Math.min(1, Math.max(0.02,
      0.08 + Math.max(0, hero.combo - 1) * 0.04 + hero.crit_next
      + critBonus + hero.crit_chance_bonus + talent("crit")
      + (hero.berserk_ready ? 0.2 : 0)
      + (hero.crit_buff_turns > 0 ? hero.crit_buff_pct : 0)
      + (hero.id === "jenya" ? 0.15 : 0)
      + (boss.vuln_turns > 0 ? 0.2 : 0)
      + itemNumber(state.items, "crit_bonus")
      - (boss.mechanic?.id === "anti_crit" ? Number(boss.mechanic.val || 0.15) : 0)
      - hardmode.critResist
      - (boss.phase2_done && boss.block > 0 ? Number(boss.phase2?.anti_crit || 0) : 0)));
    const forcedCrit = guaranteedCrit || hero.crit_next >= 1;
    const crit = canCrit && (!currentTutorial || hero.crit_next >= 1) && (forcedCrit || roll() < critChance);
    if (crit) {
      dmg = Math.round(dmg * ((hero.id === "jenya" ? 1.75 : 1.55) + hero.crit_dmg_bonus
        + talent("crit_dmg")
        + itemNumber(state.items, "crit_dmg_bonus")));
      if (hero.id === "jenya") hero.rage = Math.min(100, hero.rage + 4);
      const critHeal = itemNumber(state.items, "crit_heal") + talent("crit_heal");
      if (critHeal > 0) healHero(critHeal);
    }
    if (direct) hero.berserk_ready = false;
    if (direct && boss.mechanic?.id === "heavy_armor") {
      dmg = Math.max(1, dmg - Math.max(0, int(boss.mechanic.val, 4)));
    }
    if (direct && talent("shield_bash_pct")) dmg += Math.round(hero.block * talent("shield_bash_pct"));
    dmg = Math.max(1, Math.round(dmg));
    const wasBlock = boss.block;
    if (!pierce && boss.block > 0) {
      const armorPen = Math.max(0, Math.min(1, talent("armor_pen")));
      const absorbed = Math.min(Math.floor(boss.block * (1 - armorPen)), dmg);
      boss.block -= absorbed;
      dmg -= absorbed;
      state.blocked += absorbed;
    }
    hero.crit_next = 0;
    if (dmg > 0) {
      boss.hp = Math.max(0, boss.hp - dmg);
      state.damage += dmg;
      if (boss.mechanic?.id === "enrage_on_hit") boss.atk_bonus += Math.max(0, int(boss.mechanic.val, 1));
      if (direct && boss.reflect > 0) takeHeroDamage(boss.reflect, false);
      if (direct && talent("lifesteal") > 0) healHero(talent("lifesteal"));
      if (hero.id === "rita" && bossIsDebuffed()) healHero(2);
    }
    if (direct && boss.mechanic?.id === "thorns" && boss.hp > 0 && dmg > 0) {
      const reflect = Math.max(0, int(boss.mechanic.val, 2));
      const blocked = Math.min(hero.block, reflect);
      hero.block -= blocked;
      hero.hp = Math.max(0, hero.hp - Math.max(0, reflect - blocked));
    }
    if (direct && boss.mechanic?.id === "tax_on_hit" && boss.hp > 0 && dmg > 0) {
      hero.energy_penalty_next += Math.max(1, int(boss.mechanic.val, 1));
    }
    if (direct && hardmode.thorns > 0 && boss.hp > 0 && dmg > 0) {
      const blocked = Math.min(hero.block, hardmode.thorns);
      hero.block -= blocked;
      hero.hp = Math.max(0, hero.hp - Math.max(0, hardmode.thorns - blocked));
    }
    // Shatter happens on direct hits even if the hit was fully absorbed by the shield.
    if (direct && wasBlock > 0 && boss.block === 0 && boss.hp > 0) {
      const shatter = boss.id === "nikita" ? 14 : 4;
      boss.hp = Math.max(0, boss.hp - shatter);
      state.damage += shatter;
      hero.rage = Math.min(100, hero.rage + 10);
    }
    if (hero.id === "tanya" && (crit || (wasBlock > 0 && boss.block === 0))) {
      hero.rage = Math.min(100, hero.rage + 6);
    }
    if (direct && boss.mechanic?.id === "poison_on_hit" && boss.hp > 0
      && hero.block === 0 && !boss.poison_on_hit_used) {
      boss.poison_on_hit_used = true;
      applyHeroDebuff("poison", Math.max(0, int(boss.mechanic.val, 1)));
    }
    triggerPhase2();
    return dmg;
  };

  const applyPoison = (stacks: number) => {
    const bonus = (hero.id === "liza" ? 2 : 0)
      + Math.max(0, talent("bonus_poison"))
      + Math.max(0, itemNumber(state.items, "poison_bonus"));
    const before = boss.poison;
    boss.poison += Math.max(0, int(stacks)) + bonus;
    if (hero.id === "liza" && before < 10 && boss.poison >= 10) {
      boss.weak_turns = Math.max(boss.weak_turns, 1);
    }
    const instant = talent("poison_instant_tick");
    if (instant > 0 && boss.poison > 0) {
      dealBossDamage(Math.max(1, Math.round(boss.poison * instant)), true, false);
    }
  };

  const applyBurn = (stacks: number) => {
    const bonus = Math.max(0, itemNumber(state.items, "burn_bonus"));
    const value = Math.max(boss.burn, Math.max(0, int(stacks)) + bonus);
    boss.burn = value;
    boss.burn_turns = value > 0 ? 2 + Math.floor(value / 5) : 0;
  };

  const applyFrost = (turns: number) => {
    const value = int(turns) - (hardmode.dotShrug > 0 ? 1 : 0);
    if (value > 0) boss.frost_turns = Math.max(boss.frost_turns, value);
  };

  const tickPoison = (decay = true): number => {
    if (boss.poison <= 0) return 0;
    let dmg = Math.max(1, Math.round(boss.poison
      * (1 + Number((baseGameConfig().balance || {}).poison_pct || 0) + talent("poison_pct") + (hardmode.dotFast || 0))));
    if (hardmode.dotShrug > 0) dmg = Math.max(1, Math.ceil(dmg * (1 - hardmode.dotShrug)));
    boss.hp = Math.max(0, boss.hp - dmg);
    state.damage += dmg;
    if (decay) boss.poison = boss.poison > 1 ? Math.ceil(boss.poison / 2) : 0;
    return dmg;
  };

  const tickBurn = (tickDown = true): number => {
    if (boss.burn <= 0 || boss.burn_turns <= 0) return 0;
    let dmg = Math.max(0, Math.round(boss.burn * (1 + (hardmode.dotFast || 0))));
    if (hardmode.dotShrug > 0) dmg = Math.max(1, Math.ceil(dmg * (1 - hardmode.dotShrug)));
    const absorbed = Math.min(boss.block, dmg);
    boss.block -= absorbed;
    dmg -= absorbed;
    boss.hp = Math.max(0, boss.hp - dmg);
    state.damage += dmg;
    if (tickDown && itemNumber(state.items, "burn_persist") <= 0) {
      boss.burn_turns = Math.max(0, boss.burn_turns - 1);
    }
    if (boss.burn_turns <= 0) boss.burn = 0;
    return dmg + absorbed;
  };

  const cleanseHero = () => {
    hero.frost_turns = 0;
    hero.poison = 0;
    hero.burn = 0;
    hero.burn_turns = 0;
    hero.vuln_turns = 0;
    hero.depression_turns = 0;
    hero.card_tax = 0;
    hero.heal_cut = false;
    hero.debuff_immune_turns = Math.max(hero.debuff_immune_turns, 0);
  };

  const cleanseCommonDebuffs = () => {
    hero.poison = 0;
    hero.burn = 0;
    hero.vuln_turns = 0;
    hero.depression_turns = 0;
    hero.heal_cut = false;
  };

  const summonTag = (summon: CombatSummon, tag: string): boolean => summon.tags.includes(tag);

  const spawnSummon = (raw: unknown) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const info = raw as Record<string, any>;
    const id = String(info.id || "summon").slice(0, 64);
    const existing = state.summons.find((summon) => summon.id === id);
    const summonBonus = itemSummonStats(state.items);
    const atk = Math.max(0, int(info.atk)) + summonBonus.atk;
    const hp = Math.max(1, int(info.hp, 1)) + summonBonus.hp;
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
      deathrattle_dmg: Math.max(0, int(info.deathrattle_dmg)),
    });
  };

  const spawnEnemySummon = (raw: unknown) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const info = raw as Record<string, any>;
    const id = String(info.id || "enemy_summon").slice(0, 64);
    const hp = Math.max(1, int(info.hp, 1));
    if (state.enemy_summons.some((summon) => summon.id === id)) return;
    if (state.enemy_summons.length >= 2) state.enemy_summons.shift();
    state.enemy_summons.push({
      id,
      name: String(info.name || id).slice(0, 120),
      atk: Math.max(0, int(info.atk)),
      hp,
      max_hp: Math.max(hp, int(info.max_hp, hp)),
      tags: tagList(info.tags),
      value: Math.max(0, int(info.value)),
      deathrattle_dmg: Math.max(0, int(info.deathrattle_dmg)),
      stun_turns: 0,
    });
  };

  const summonDeath = (summon: CombatSummon) => {
    const at = state.summons.indexOf(summon);
    if (at >= 0) state.summons.splice(at, 1);
    if (summon.deathrattle_dmg > 0 && boss.hp > 0) {
      dealBossDamage(summon.deathrattle_dmg, true, false);
    }
    hero.energy += Math.max(0, itemNumber(state.items, "summon_death_energy"));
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
      if (summonTag(summon, "heal")) healHero(summon.value || 1);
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
    const dealt = dealBossDamage(hit + boss.block, true, false);
    for (let i = state.enemy_summons.length - 1; i >= 0; i--) {
      const summon = state.enemy_summons[i];
      if (!summon || summon.hp <= 0) continue;
      summon.hp = Math.max(0, summon.hp - hit);
      if (summon.hp <= 0) state.enemy_summons.splice(i, 1);
    }
    return dealt;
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

  const tryStunBoss = (): boolean => {
    if (boss.hp <= 0) return false;
    if (boss.stun_resist > 0 && roll() < boss.stun_resist) {
      dealBossDamage(Math.min(45, 6 + Math.round(boss.max_hp * 0.025)), true, false);
      return false;
    }
    boss.stun_turns = Math.max(boss.stun_turns, 1);
    return true;
  };

  const stunBossOrPure = (): number => {
    if (boss.stun_turns > 0) {
      boss.vuln_turns = Math.max(boss.vuln_turns, 1);
      return dealBossDamage(Math.min(45, 6 + Math.round(boss.max_hp * 0.025)), true, false);
    }
    tryStunBoss();
    return 0;
  };

  const applyHeroDebuff = (kind: "poison" | "burn" | "weak" | "vuln", amount: number) => {
    const value = Math.max(0, int(amount));
    if (!value) return;
    if (hero.debuff_immune_turns > 0) return;
    if (hero.id === "artem") {
      hero.pohuism = Math.min(100, (hero.pohuism || 0) + 20);
      if (roll() < 0.5) {
        hero.block += 6;
        dealBossDamage(4, true, false);
        return;
      }
    }
    if (hero.id === "ruslan") boss.penalty += 3;
    if (kind === "poison") hero.poison += value;
    if (kind === "burn") {
      hero.burn = Math.max(hero.burn, value);
      // Mirrors combat_dots.js: burn lasts 2 turns plus one per 5 damage.
      hero.burn_turns = Math.max(hero.burn_turns, 2 + Math.floor(value / 5));
    }
    if (kind === "weak") hero.weak_turns = Math.max(hero.weak_turns, value);
    if (kind === "vuln") hero.vuln_turns = Math.max(hero.vuln_turns, value);
  };

  const applySynergyBonus = (bonus: Record<string, any>, mainDealt: number) => {
    if (!bonus || typeof bonus !== "object") return;
    if (Number(bonus.dmg_mult) > 1 && mainDealt > 0) {
      dealBossDamage(Math.round(mainDealt * (Number(bonus.dmg_mult) - 1)), Boolean(bonus.pierce), false);
    }
    if (bonus.pierce === true && state.blocked > 0) {
      dealBossDamage(state.blocked, true, false);
    } else if (Number(bonus.pierce) > 0) {
      dealBossDamage(int(bonus.pierce), true, false);
    }
    if (Number(bonus.vuln) > 0) boss.vuln_turns = Math.max(boss.vuln_turns, int(bonus.vuln));
    if (Number(bonus.poison) > 0) applyPoison(int(bonus.poison));
    if (Number(bonus.burn) > 0) applyBurn(int(bonus.burn));
    if (Number(bonus.energy) > 0) hero.energy += int(bonus.energy);
    if (Number(bonus.draw) > 0) drawCards(state, int(bonus.draw), roll);
    if (Number(bonus.cd_reduce) > 0) reduceCooldowns(int(bonus.cd_reduce), false);
    if (Number(bonus.cd_reduce_all) > 0) reduceCooldowns(int(bonus.cd_reduce_all), true);
    if (bonus.detonate_dots) {
      boss.block = 0;
      const factor = Number(bonus.detonate_dots) || 0;
      const amount = factor > 0 && factor <= 4
        ? factor * (boss.poison + boss.burn)
        : factor;
      if (amount > 0) dealBossDamage(amount, true, true);
    }
    if (bonus.summon_attack) attackSummons();
    if (bonus.summon_buff) buffSummons(bonus.summon_buff);
    if (Number(bonus.stun) > 0) {
      const chance = Math.min(0.95, Number(bonus.stun) >= 1 ? 1 : Number(bonus.stun));
      if (roll() < chance) stunBossOrPure();
    }
    if (Number(bonus.penalty) > 0) boss.penalty += int(bonus.penalty);
    if (Number(bonus.atk_strip) > 0) boss.atk_bonus = Math.max(-8, boss.atk_bonus - int(bonus.atk_strip));
    if (Number(bonus.shield_steal) > 0) {
      const stolen = Math.min(boss.block, int(bonus.shield_steal));
      boss.block -= stolen;
      hero.block += stolen;
    }
    if (Number(bonus.heal) > 0) healHero(int(bonus.heal));
    if (Number(bonus.block) > 0) gainHeroBlock(int(bonus.block));
    if (Number(bonus.rage) > 0) hero.rage = Math.min(100, hero.rage + int(bonus.rage));
    if (Number(bonus.tick_dots) > 0) {
      for (let i = 0; i < Math.max(1, int(bonus.tick_dots)); i += 1) {
        tickPoison(false);
        tickBurn(false);
      }
    }
  };

  const triggerCategorySynergy = (category: string) => {
    const key = SYNERGY_CATEGORY[category] || category;
    if (!["toxic", "attack", "guard", "combo"].includes(key)) return;
    state.synergy[key] = (state.synergy[key] || 0) + 1;
    if (state.synergy[key] < 3) return;
    state.synergy[key] = 0;
    if (key === "toxic") {
      applyPoison(5);
      boss.weak_turns = Math.max(boss.weak_turns, 1);
      dealBossDamage(6, true, false);
    } else if (key === "attack") {
      hero.berserk_ready = true;
      hero.rage = Math.min(100, hero.rage + 10);
    } else if (key === "guard") {
      gainHeroBlock(8);
      hero.energy += 1;
    } else if (key === "combo") {
      drawCards(state, 1, roll);
      for (const ally of Object.values(state.allies)) {
        if (ally.cd > 0) ally.cd = Math.max(0, ally.cd - 1);
      }
      const live = state.summons.filter((summon) => summon.hp > 0);
      for (const summon of live) {
        summon.atk += 2;
        summon.hp += 4;
        summon.max_hp += 4;
      }
      if (!live.length) gainHeroBlock(4);
    }
  };

  const useUltimate = (): string | null => {
    if (hero.rage < 100) return "ult_not_ready";
    const ult = HERO_CACHE.get(hero.id)?.ult as Record<string, any> | undefined;
    if (!ult) return "hero_ult_missing";
    hero.rage = 0;
    const ultMult = 1 + (hero.hero_dmg_buff_turns > 0 ? hero.hero_dmg_buff_pct : 0);
    if (hero.id === "tanya") {
      for (let i = 0; i < Math.max(1, int(ult.hits, 4)); i += 1) {
        dealBossDamage(Math.max(1, Math.round((int(ult.dmg, 9) + i * 3) * ultMult)), true, true, false, 0, false);
        if (boss.hp <= 0) break;
        if (roll() < Number(ult.effect_chance || 0.33)) {
          const fx = ["stun", "burn", "vuln", "shred"][Math.floor(roll() * 4)];
          if (fx === "stun") stunBossOrPure();
          if (fx === "burn") applyBurn(4);
          if (fx === "vuln") boss.vuln_turns = Math.max(boss.vuln_turns, 2);
          if (fx === "shred") {
            boss.block = Math.floor(boss.block * 0.5);
            boss.atk_bonus = Math.max(-4, boss.atk_bonus - 3);
          }
        }
      }
    } else if (hero.id === "rita") {
      const shield = boss.block;
      const atk = Math.max(0, boss.atk_bonus + boss.temp_atk_bonus);
      boss.block = 0;
      boss.atk_bonus = 0;
      boss.temp_atk_bonus = 0;
      hero.block += shield;
      hero.atk_transfer += atk;
      stunBossOrPure();
      if (!shield && !atk) {
        hero.hero_dmg_buff_pct = Math.max(hero.hero_dmg_buff_pct, Number(ult.comp_pct || 0.15));
        hero.hero_dmg_buff_turns = Math.max(hero.hero_dmg_buff_turns, int(ult.comp_turns, 2) + 1);
      }
    } else if (hero.id === "liza") {
      const shield = boss.block;
      boss.block = 0;
      const raw = shield > 0 ? Math.round(shield * Number(ult.dmg_shield_pct || 0.5)) : int(ult.no_shield_dmg, 18);
      const dealt = dealBossDamage(Math.max(1, raw), true, false);
      healHero(Math.round(dealt * Number(ult.heal_pct || 0.5)));
    } else if (hero.id === "artem") {
      hero.skip_enemy_turn = Math.max(1, int(ult.skip_enemy_turn, 1));
      hero.hero_dmg_buff_pct = Math.max(hero.hero_dmg_buff_pct, Number(ult.dmg_buff_pct || 0.5));
      hero.hero_dmg_buff_turns = Math.max(hero.hero_dmg_buff_turns, int(ult.dmg_buff_turns, 1) + 1);
    } else if (hero.id === "jenya") {
      const slot = Array.isArray(ult.slot) ? ult.slot : [];
      const applySlotPick = (pick: Record<string, any> | null) => {
        const kind = String(pick?.id || "dmg");
        if (kind === "dmg") dealBossDamage(int(pick?.val, 6), true, false);
        if (kind === "shield") hero.block += Math.max(1, int(pick?.val, 6));
        if (kind === "poison") applyPoison(int(pick?.val, 4));
        if (kind === "burn") applyBurn(int(pick?.val, 4));
        if (kind === "frost") applyFrost(int(pick?.turns, 2));
        if (kind === "stun") stunBossOrPure();
      };
      const picks: Array<Record<string, any> | null> = [];
      for (let i = 0; i < 3; i += 1) {
        const pick = slot.length ? slot[Math.floor(roll() * slot.length)] : null;
        picks.push(pick);
        applySlotPick(pick);
      }
      if (picks[0] && picks[1] && picks[2] && String(picks[0].id || "") === String(picks[1].id || "") && String(picks[0].id || "") === String(picks[2].id || "")) {
        applySlotPick(picks[0]);
        applySlotPick(picks[0]);
      }
    } else if (hero.id === "ruslan") {
      boss.fine_turns = int(ult.fine_turns, 3);
      boss.fine_pct = Number(ult.fine_pct || 0.05);
      boss.fine_heal = int(ult.fine_heal, 3);
    }
    return null;
  };

  const cleanseOneHeroDebuff = (): boolean => {
    const keys: Array<"poison" | "burn" | "frost_turns" | "vuln_turns" | "depression_turns" | "heal_cut" | "card_tax"> = [
      "poison", "burn", "frost_turns", "vuln_turns", "depression_turns", "heal_cut", "card_tax",
    ];
    for (const key of keys) {
      if (hero[key]) {
        if (key === "heal_cut") hero.heal_cut = false;
        else hero[key] = 0;
        return true;
      }
    }
    return false;
  };

  const resolveAllyAction = (allyId: string, skillId: string): string | null => {
    if (Boolean((setup as Record<string, any>).solo_mode)) {
      if ((allyId === "jenya" || allyId === "zhenya") && skillId === "bet" && (hero.id === "jenya" || hero.id === "zhenya")) {
        if ((state as Record<string, any>).bet_used_turn) return "bet_used_this_turn";
        (state as Record<string, any>).bet_used_turn = true;
        if (hero.block >= 6) hero.block -= 6;
        else if (hero.hp > 5) hero.hp -= 4;
        if (roll() < 0.55) {
          hero.energy += 1;
          drawCards(state, 1, roll);
          hero.hero_dmg_buff_pct = Math.max(hero.hero_dmg_buff_pct, 0.5);
          hero.hero_dmg_buff_turns = Math.max(hero.hero_dmg_buff_turns, 1);
          hero.crit_next = 1;
        } else {
          hero.hp = Math.max(1, hero.hp - 3);
          hero.rage = Math.min(100, hero.rage + 12);
        }
        return null;
      }
      return "solo_no_allies";
    }
    const ally = ALLY_CACHE.get(allyId);
    if (!ally) return "ally_not_supported";
    const skills = Array.isArray(ally.skills) ? ally.skills as Array<Record<string, any>> : [];
    const ult = ally.ult as Record<string, any> | undefined;
    const isUlt = Boolean(ult && ult.id === skillId);
    const skillIndex = skills.findIndex((skill) => skill.id === skillId);
    if (!isUlt && skillIndex < 0) return "ally_skill_not_supported";

    const hasExplicitAllyLv = setup.ally_levels?.[allyId] !== undefined;
    const level = Math.max(1, Math.min(10, int(setup.ally_levels?.[allyId], 1)));
    if (!isUlt && hasExplicitAllyLv) {
      const unlockLv = Number(skills[skillIndex]?.unlock_lv) || (skillIndex === 0 ? 1 : skillIndex === 1 ? 3 : 5);
      if (level < unlockLv) return "ally_skill_locked";
    }
    const skillLevel = (idx: number): number => {
      if (idx === 0) return level >= 9 ? 4 : level >= 6 ? 3 : level >= 2 ? 2 : 1;
      if (idx === 1) return level >= 9 ? 4 : level >= 6 ? 3 : level >= 3 ? 2 : 1;
      if (idx === 2) return level >= 10 ? 4 : level >= 7 ? 3 : level >= 4 ? 2 : 1;
      return level >= 10 ? 4 : level >= 7 ? 3 : level >= 5 ? 2 : 1;
    };
    const ultLevel = level >= 10 ? 3 : level >= 8 ? 2 : level >= 5 ? 1 : 0;
    if (isUlt && ultLevel <= 0) return "ally_ult_locked";
    const allyState = state.allies[allyId];
    if (!allyState) return "ally_not_active";
    if (allyState.incapacitated || allyState.unavailable_turns > 0) return "ally_unavailable";
    if (!isUlt && allyState.cd > 0 && allyState.charge < 3) return "ally_on_cooldown";
    if (isUlt && !allyState.ultReady) return "ally_ult_not_ready";
    const rawSympathy = Number((setup as Record<string, any>).ally_sympathy_mult?.[allyId]);
    const sympathyMult = Number.isFinite(rawSympathy) && rawSympathy > 0 ? Math.max(0.75, Math.min(1.25, rawSympathy)) : 1;
    const sympathyTier = Math.max(1, Math.min(5, int((setup as Record<string, any>).ally_sympathy_tier?.[allyId], sympathyMult >= 1.24 ? 5 : 3)));
    const skillScale = (1 + (skillLevel(skillIndex) - 1) * 0.2) * sympathyMult;
    const ultScale = 1 + (ultLevel - 1) * 0.25;
    // The client resets ally uses each encounter and requires three normal
    // skills before an ult. Enforce the same rule in the authoritative sim.
    if (isUlt) {
      allyState.ultReady = false;
    } else {
      const requiredUses = Math.max(1, int(ult?.required_uses, 3));
      allyState.uses += 1;
      if (allyState.uses >= requiredUses) {
        allyState.uses = 0;
        allyState.ultReady = true;
      }
    }
    allyState.charge = 0;
    allyState.cd = Math.max(1, int(ally.cooldown, 6));

    if (skillId === "liza_ult") {
      hero.revive_charge = true;
      return null;
    }
    if (skillId === "rita_ult") {
      const aoe = Math.max(1, Math.round(Number(ult?.aoe || 12)));
      dealBossDamage(aoe, true, false);
      for (const summon of state.enemy_summons.slice()) {
        if (summon.hp <= 0) continue;
        summon.hp = Math.max(0, summon.hp - aoe);
        if (summon.hp <= 0) {
          state.enemy_summons.splice(state.enemy_summons.indexOf(summon), 1);
        } else {
          summon.stun_turns = Math.max(summon.stun_turns, int(ult?.summon_stun, 1));
        }
      }
      return null;
    }
    if (skillId === "tanya_ally_ult") {
      dealBossDamage(Math.max(1, int(ult?.dmg, 22)), true, false);
      boss.block = Math.floor(boss.block * 0.5);
      boss.atk_bonus = Math.max(-4, boss.atk_bonus - 3);
      return null;
    }
    if (skillId === "artem_ally_ult") {
      hero.team_damage_reduction_next = Math.max(0, Number(ult?.team_dmg_reduction || 0.5));
      return null;
    }
    if (skillId === "jenya_ally_ult") {
      const pool = Array.isArray(ult?.team_buffs) ? ult.team_buffs as Array<Record<string, any>> : [];
      const pick = pool.length ? pool[Math.floor(roll() * pool.length)] : null;
      if (pick) {
        if (Number(pick.crit_turns) > 0) {
          hero.crit_buff_turns = Math.max(hero.crit_buff_turns, int(pick.crit_turns));
          hero.crit_buff_pct = Math.max(hero.crit_buff_pct, Number(pick.crit_pct ?? 0.25));
        }
        if (Number(pick.rage) > 0) hero.rage = Math.min(100, hero.rage + int(pick.rage));
        if (Number(pick.block) > 0) hero.block += int(pick.block);
        if (Number(pick.energy) > 0) hero.energy += int(pick.energy);
        if (Number(pick.draw) > 0) drawCards(state, int(pick.draw), roll);
        if (Number(pick.dmg_buff_pct) > 0) {
          hero.hero_dmg_buff_pct = Math.max(hero.hero_dmg_buff_pct, Number(pick.dmg_buff_pct));
          hero.hero_dmg_buff_turns = Math.max(hero.hero_dmg_buff_turns, int(pick.dmg_buff_turns, 2));
        }
      }
      return null;
    }
    if (skillId === "ruslan_ally_ult") {
      boss.block = 0;
      boss.atk_bonus = Math.min(0, boss.atk_bonus);
      boss.temp_atk_bonus = Math.min(0, boss.temp_atk_bonus);
      boss.buff_ban_turns = Math.max(boss.buff_ban_turns, int(ult?.buff_ban_turns, 2));
      return null;
    }

    const skill = isUlt ? ult! : skills[skillIndex];
    let obj = skill;
    if (Array.isArray(skill.random_outcomes) && skill.random_outcomes.length) {
      const total = skill.random_outcomes.reduce((sum: number, outcome: Record<string, any>) => sum + (Number(outcome.weight) || 1), 0);
      let pick = roll() * total;
      obj = skill.random_outcomes[skill.random_outcomes.length - 1];
      for (const outcome of skill.random_outcomes) {
        pick -= Number(outcome.weight) || 1;
        if (pick <= 0) {
          obj = outcome;
          break;
        }
      }
    }
    const scale = isUlt ? ultScale : skillScale;
    const scaled = (value: unknown): number => Math.round((Number(value) || 0) * scale);

    const applyBonus3 = () => {
      if (skillIndex === 2 && sympathyTier >= 5) {
        dealBossDamage(6, true, false);
        gainHeroBlock(4);
      }
    };

    if (skillId === "liza_shield") {
      hero.block += Math.max(0, int(skill.block, 11));
      hero.reflect_turns = Math.max(hero.reflect_turns, 1);
      hero.reflect_pct = Math.max(hero.reflect_pct, 0.5);
      dealBossDamage(Math.max(0, int(skill.dmg, 5)), true, false);
      applyBonus3();
      return null;
    }
    if (skillId === "liza_table") {
      boss.block = 0;
      boss.atk_bonus = 0;
      boss.weak_turns = Math.max(boss.weak_turns, int(skill.weak, 2));
      dealBossDamage(Math.max(0, int(skill.dmg, 7)), true, false);
      applyBonus3();
      return null;
    }
    if (skillId === "rita_bat") {
      const damage = !boss.is_creep && boss.rating >= 8 ? int(skill.dmg_high, 21) : int(skill.dmg, 15);
      dealBossDamage(Math.max(0, damage), true, false);
      boss.weak_turns = Math.max(boss.weak_turns, int(skill.weak, 2));
      applyBonus3();
      return null;
    }
    if (skillId === "rita_carbonara") {
      healHero(Math.max(0, int(skill.heal, 14)));
      cleanseCommonDebuffs();
      applyBonus3();
      return null;
    }

    if (Number(obj.self_dmg) > 0) hero.hp = Math.max(1, hero.hp - int(obj.self_dmg));
    if (obj.strip) {
      boss.block = 0;
      boss.atk_bonus = 0;
    }
    if (Number(obj.atk_strip) > 0) boss.atk_bonus = Math.max(-5, boss.atk_bonus - int(obj.atk_strip));
    if (obj.cleanse) cleanseCommonDebuffs();
    if (obj.cleanse_one) cleanseOneHeroDebuff();
    if (Number(obj.block) > 0) gainHeroBlock(Math.max(0, scaled(obj.block)));
    if (Number(obj.heal) > 0) healHero(Math.max(0, scaled(obj.heal)));
    if (Number(obj.energy) > 0) hero.energy += int(obj.energy);
    if (Number(obj.draw) > 0) drawCards(state, int(obj.draw), roll);
    if (Number(obj.rage) > 0) hero.rage = Math.min(100, hero.rage + Math.max(0, scaled(obj.rage)));
    if (Number(obj.crit_turns) > 0) {
      hero.crit_buff_turns = Math.max(hero.crit_buff_turns, int(obj.crit_turns));
      hero.crit_buff_pct = Math.max(hero.crit_buff_pct, Number(obj.crit_pct ?? 0.2));
    }
    if (obj.reflect) {
      hero.reflect_turns = Math.max(hero.reflect_turns, 1);
      hero.reflect_pct = Math.max(hero.reflect_pct, Number(obj.reflect) || 0.5);
    }
    if (Number(obj.poison) > 0) applyPoison(Math.max(0, scaled(obj.poison)));
    if (Number(obj.burn) > 0) applyBurn(Math.max(0, scaled(obj.burn)));
    if (Number(obj.weak) > 0) boss.weak_turns = Math.max(boss.weak_turns, int(obj.weak));
    if (Number(obj.vuln) > 0) boss.vuln_turns = Math.max(boss.vuln_turns, int(obj.vuln));
    if (Number(obj.dmg) > 0) dealBossDamage(Math.max(0, scaled(obj.dmg)), true, false);
    if (Number(obj.stun) > 0 && roll() < Number(obj.stun)) stunBossOrPure();
    if (skillIndex === 2 && sympathyTier >= 5) {
      dealBossDamage(6, true, false);
      gainHeroBlock(4);
    }
    return null;
  };

  const bossHit = (value: unknown): number => {
    const raw = Math.max(0, int(value));
    const enraged = hardmode.enrage > 0 && boss.hp > 0 && boss.hp < boss.max_hp * 0.2;
    return Math.round(raw * (enraged ? 1 + hardmode.enrage : 1));
  };

  const bossTurn = () => {
    if (boss.penalty > 0 && boss.hp > 0) {
      dealBossDamage(boss.penalty, true, false);
      if (boss.hp <= 0) return;
    }
    if (hero.skip_enemy_turn > 0) {
      hero.skip_enemy_turn = 0;
      if (boss.stun_turns > 0) boss.stun_turns = 0;
      return;
    }
    if (boss.stun_turns > 0) {
      boss.stun_turns -= 1;
      return;
    }
    // Vova forces his first move for battle turns 1-2; the client then punishes
    // the sprint at the end of turn 2.
    const forcedVova = !boss.is_creep && boss.id === "vova" && state.turns <= 2;
    const forcedNikita = !boss.is_creep && boss.id === "nikita" && state.turns % 4 === 3;
    const adaptive = boss.mechanic?.id === "adaptive"
      ? (() => {
          const byId = (id: string) => boss.moves.find((row) => String(row.id) === id);
          if (hero.hp <= Math.max(1, hero.max_hp * 0.35)) return byId("taxi_home");
          if (boss.hp <= Math.max(1, boss.max_hp * 0.5)) return byId("taxi_ram");
          if (hero.hp >= Math.max(1, hero.max_hp * 0.7)) return byId("taxi_cut");
          return byId("taxi_fare");
        })()
      : null;
    const move = adaptive || (forcedVova
      ? boss.moves[0]
      : forcedNikita
        ? boss.moves[2]
        : boss.moves[boss.move_index % boss.moves.length]);
    if (!adaptive && !forcedVova && !forcedNikita) boss.move_index += 1;
    if (!move) return;
    const kind = String(move.type || "attack");
    const blockGain = boss.buff_ban_turns > 0 ? 0 : Math.max(0, int(move.block));
    if (blockGain > 0) boss.block += blockGain;
    if (kind === "attack_self") {
      if (Number(move.dmg) > 0) takeHeroDamage(bossHit(move.dmg));
      if (Number(move.self_dmg) > 0) boss.hp = Math.max(1, boss.hp - Math.max(0, int(move.self_dmg)));
    } else if (kind === "multi" || kind === "multi_attack") {
      const hits = Math.max(1, int(move.hits, 2));
      for (let i = 0; i < hits; i += 1) {
        if (Number(move.dmg) > 0) takeHeroDamage(bossHit(move.dmg));
        if (hero.hp <= 0) break;
      }
    } else if (kind === "lightning") {
      const hit = Math.max(0, bossHit(move.dmg));
      takeHeroDamage(hit + hero.block, true, true);
      for (const summon of state.summons.slice()) {
        if (summon.hp <= 0) continue;
        summon.hp -= Math.max(1, hit);
        if (summon.hp <= 0) summonDeath(summon);
      }
    } else if (kind === "pierce" || kind === "pierce_attack" || kind === "buff_cheat") {
      takeHeroDamage(bossHit(move.dmg), true, false, true);
    } else if (kind === "evade") {
      takeHeroDamage(bossHit(move.dmg));
      boss.evade_turns = Math.max(boss.evade_turns, 1);
    } else if (kind === "steal_block_hit") {
      const stolen = Math.floor(hero.block * 0.5);
      if (stolen > 0) {
        hero.block -= stolen;
        if (boss.buff_ban_turns <= 0) boss.block += stolen;
      }
      takeHeroDamage(bossHit(move.dmg));
    } else if (kind === "debuff_depress") {
      takeHeroDamage(bossHit(move.dmg));
      hero.depression_turns = Math.max(hero.depression_turns, 2);
    } else if (kind === "summon") {
      takeHeroDamage(bossHit(move.dmg));
      const summon = move.summon && typeof move.summon === "object" ? move.summon as Record<string, any> : null;
      if (summon && !(move.no_stack && state.enemy_summons.some((row) => row.id === String(summon.id)))) {
        spawnEnemySummon(summon);
      }
    } else if (Number(move.dmg) > 0) {
      takeHeroDamage(bossHit(move.dmg));
    }
    if (hero.hp > 0) {
      if (Number(move.poison) > 0) applyHeroDebuff("poison", int(move.poison));
      if (kind === "poison" && (move.id === "chips" || move.id === "crunch_mic")) hero.heal_cut = true;
      if (Number(move.burn) > 0) applyHeroDebuff("burn", int(move.burn));
      if (Number(move.weak) > 0) applyHeroDebuff("weak", int(move.weak));
      if (Number(move.vuln) > 0) applyHeroDebuff("vuln", int(move.vuln));
      if (Number(move.frost) > 0) hero.frost_turns = Math.max(hero.frost_turns, int(move.frost));
      if (kind === "buff_atk" && Number(move.atk_up) > 0 && boss.buff_ban_turns <= 0) boss.atk_bonus += int(move.atk_up);
      if (kind === "attack_discard") hero.rage = Math.min(100, hero.rage + 6);
      if (kind === "tax" || kind === "attack_tax") hero.card_tax = Math.max(hero.card_tax, int(move.tax, 1));
      if (kind === "vulnerable" || kind === "debuff_vuln") {
        hero.vuln_turns = Math.max(hero.vuln_turns, int(move.vuln, 2));
      }
      if (kind === "steal_card") {
        boss.hp = Math.min(boss.max_hp, boss.hp + 10);
        hero.hand_penalty_next = Math.max(hero.hand_penalty_next, 1);
      }
      if (kind === "choke" || kind === "attack_energy_drain") {
        hero.energy_penalty_next = Math.max(hero.energy_penalty_next, int(move.drain, 1));
      }
      if (kind === "drain" && Number(move.heal) > 0) {
        const rawHeal = Math.max(0, int(move.heal));
        const actualHeal = boss.frost_turns > 0 ? Math.max(1, Math.round(rawHeal * 0.5)) : rawHeal;
        boss.hp = Math.min(boss.max_hp, boss.hp + actualHeal);
      }
      if (kind === "lock_ally_cd") {
        const lockTurns = Math.max(1, int(move.turns, 2));
        for (const allyState of Object.values(state.allies)) {
          allyState.unavailable_turns = Math.max(allyState.unavailable_turns || 0, lockTurns);
        }
      }
      if (kind === "lock") {
        hero.hand_penalty_next = Math.max(hero.hand_penalty_next, 1);
      }
    }
    const hadOffense = Number(move.dmg) > 0 || blockGain > 0 || Number(move.atk_up) > 0;
    if (hadOffense && boss.penalty > 0 && boss.hp > 0) {
      dealBossDamage(boss.penalty, true, false);
    }
    if (boss.phase2_done && boss.hp > 0) {
      const p2 = boss.phase2;
      if (p2?.extra_hit && Number(move.dmg) > 0 && hero.hp > 0) {
        takeHeroDamage(Math.max(4, Math.round(bossHit(move.dmg) * 0.6)));
        boss.hp = Math.max(1, boss.hp - 3);
      }
      if (Number(p2?.rage_drain) > 0 && Number(move.dmg) > 0 && hero.rage > 0) {
        hero.rage = Math.max(0, hero.rage - Math.max(0, int(p2?.rage_drain)));
      }
      if (p2?.auto_evade && state.turns % 2 === 0) {
        boss.evade_turns = Math.max(boss.evade_turns, 1);
      }
      if (Number(p2?.shield_steal) > 0 && hero.block >= 15) {
        const stolen = Math.min(hero.block, Math.max(0, int(p2?.shield_steal)));
        hero.block -= stolen;
        if (boss.buff_ban_turns <= 0) boss.block += stolen;
      } else if (Number(p2?.shield_steal) > 0) {
        hero.vuln_turns = Math.max(hero.vuln_turns, 2);
      }
      if (Number(p2?.regen_shield) > 0 && (boss.id !== "egor" || boss.block > 0) && boss.buff_ban_turns <= 0) {
        boss.block += Math.max(0, int(p2?.regen_shield));
      }
      if (Number(p2?.cleanse_poison) > 0) {
        boss.poison = Math.max(0, boss.poison - int(p2?.cleanse_poison));
      }
      if (p2?.summon && Number(p2.summon_every) > 0 && state.turns % Number(p2.summon_every) === 0) {
        spawnEnemySummon(p2.summon);
      }
      if (Number(p2?.passive_burn) > 0 && boss.block > 0) {
        applyHeroDebuff("burn", int(p2?.passive_burn));
      }
    }
    if (boss.hp > 0) {
      if (boss.mechanic?.id === "shield_regen_hp" && boss.block > 0) {
        boss.hp = Math.min(boss.max_hp, boss.hp + Math.max(0, int(boss.mechanic.val, 6)));
      }
      if (boss.mechanic?.id === "regen_hp") {
        boss.hp = Math.min(boss.max_hp, boss.hp + Math.max(0, int(boss.mechanic.val, 5)));
      }
      if (boss.mechanic?.id === "shield_every_turn" && boss.buff_ban_turns <= 0) {
        boss.block += Math.max(0, int(boss.mechanic.val, 6));
      }
      if (boss.mechanic?.id === "cleanse_debuff") {
        boss.poison = Math.max(0, boss.poison - Math.max(0, int(boss.mechanic.val, 1)));
        boss.vuln_turns = Math.max(0, boss.vuln_turns - Math.max(0, int(boss.mechanic.val, 1)));
      }
      if (boss.mechanic?.id === "debt_tax") {
        hero.card_tax = Math.max(hero.card_tax, Math.max(0, int(boss.mechanic.val, 1)));
      }
      if (boss.mechanic?.id === "card_thief" && state.turns >= 2 && state.turns % 2 === 0) {
        hero.depression_turns = Math.max(hero.depression_turns, 1);
      }
      if (boss.mechanic?.id === "heal_while_taunt") {
        const tauntAlive = state.enemy_summons.some((summon) => summon.hp > 0 && summonTag(summon, "taunt"));
        if (tauntAlive) {
          boss.hp = Math.min(boss.max_hp, boss.hp + Math.max(0, int(boss.mechanic.val, 9)));
          hero.depression_turns = Math.max(hero.depression_turns, 1);
        } else if (boss.mechanic?.no_respawn !== true) {
          spawnEnemySummon((setup.start_summons || [])[0]);
        }
      }
      if (boss.mechanic?.id === "no_shield_ping" && hero.block <= 0) {
        hero.hp = Math.max(0, hero.hp - Math.max(0, int(boss.mechanic.val, 2)));
      }
      if (boss.mechanic?.id === "enrage_turn" && boss.weak_turns === 0) {
        boss.atk_bonus += Math.max(0, int(boss.mechanic.val, 2));
      }
    }
    if (boss.id === "vova" && state.turns === 2) {
      boss.atk_bonus = Math.max(-4, boss.atk_bonus - 4);
    }
    if (boss.hp > 0 && boss.buff_ban_turns <= 0) {
      if (hardmode.atkGrowth) boss.atk_bonus = Math.min(10, boss.atk_bonus + 1);
      if (hardmode.regen) boss.block += hardmode.regen;
      if (hardmode.enrage && boss.hp < boss.max_hp * 0.2) {
        boss.atk_bonus = Math.min(10, boss.atk_bonus + 1);
      }
    }
    if (hardmode.energyDrain && hero.energy >= 3) {
      hero.energy = Math.max(0, hero.energy - hardmode.energyDrain);
    }
    boss.temp_atk_bonus = 0;
    boss.poison_on_hit_used = false;
  };

  const endTurn = () => {
    if (hardmode.handPunish && state.hand.length >= 6 && hero.hp > 0) {
      hero.hp = Math.max(0, hero.hp - hardmode.handPunish);
    }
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
    hero.card_tax = 0;
    state.cost_mods = {};
    state.cost2_used = false;
    state.discard_pile.push(...state.hand);
    state.hand = [];
    for (const key of Object.keys(state.cooldowns)) {
      state.cooldowns[key] = Math.max(0, state.cooldowns[key] - 1);
      if (!state.cooldowns[key]) delete state.cooldowns[key];
    }
    for (const ally of Object.values(state.allies)) {
      if (ally.cd > 0) ally.cd -= 1;
      if (!ally.incapacitated && ally.unavailable_turns <= 0) {
        ally.charge = Math.min(3, (ally.charge || 0) + 1);
      } else if (ally.unavailable_turns > 0) {
        ally.unavailable_turns -= 1;
      }
    }
    if (difficulty >= 4 && state.turns >= 2) {
      const envPool = ["ally_freeze", "boss_fury", "energy_drain", "poison_mist", "cursed_aegis"] as const;
      const picked = state.turns === 2
        ? envPool[Math.min(envPool.length - 1, Math.floor(roll() * envPool.length))]
        : ((state as Record<string, any>).active_env_mod as (typeof envPool)[number] | undefined);
      if (picked) {
        (state as Record<string, any>).active_env_mod = picked;
        const firstReady = Object.values(state.allies).find((a) => !a.incapacitated && a.unavailable_turns <= 0);
        if (picked === "ally_freeze" && firstReady && (state.turns === 2 || state.turns % 3 === 2)) {
          firstReady.unavailable_turns = 1;
        } else if (picked === "boss_fury" && boss.hp > 0) {
          boss.atk_bonus = Math.min(10, boss.atk_bonus + (state.turns === 2 ? 2 : 1));
        } else if (picked === "energy_drain" && (state.turns === 2 || state.turns % 2 === 0)) {
          hero.energy = Math.max(0, hero.energy - 1);
        } else if (picked === "poison_mist") {
          hero.poison = Math.max(0, hero.poison + (state.turns === 2 ? 2 : 1));
        } else if (picked === "cursed_aegis" && boss.hp > 0) {
          boss.block += state.turns === 2 ? 8 : 4;
        }
      }
    }
    if (hero.crit_buff_turns > 0) hero.crit_buff_turns -= 1;
    if (hero.hero_dmg_buff_turns > 0) hero.hero_dmg_buff_turns -= 1;
    if (hero.hero_dmg_buff_turns <= 0) hero.hero_dmg_buff_pct = 0;
    // Client order: hero burn/poison, then boss poison/burn. A lethal hero tick
    // must end the battle before the boss dies to its own DoT.
    if (hero.burn > 0 && hero.burn_turns > 0) {
      const burn = Math.max(0, hero.burn);
      const absorbed = Math.min(hero.block, burn);
      hero.block -= absorbed;
      hero.hp = Math.max(0, hero.hp - (burn - absorbed));
      hero.burn_turns -= 1;
      if (hero.burn_turns <= 0) hero.burn = 0;
    }
    if (hero.hp <= 0) return;
    if (hero.poison > 0) {
      hero.hp = Math.max(0, hero.hp - Math.max(1, Math.round(hero.poison * (1 + Number((baseGameConfig().balance || {}).poison_pct || 0)))));
      hero.poison = hero.poison > 1 ? Math.ceil(hero.poison / 2) : 0;
    }
    if (hero.hp <= 0) return;
    if (hero.frost_turns > 0) hero.frost_turns -= 1;
    if (boss.poison > 0) {
      tickPoison();
      if (difficulty >= 3 && boss.poison > 0 && boss.hp > 0) tickPoison();
    }
    if (boss.hp <= 0) return;
    if (boss.burn > 0 && boss.burn_turns > 0) {
      tickBurn();
      if (difficulty >= 3 && boss.burn > 0 && boss.burn_turns > 0 && boss.hp > 0) tickBurn();
    }
    if (boss.hp <= 0) return;
    if (boss.fine_turns > 0 && boss.hp > 0) {
      boss.fine_turns -= 1;
      dealBossDamage(Math.max(1, Math.round(boss.max_hp * boss.fine_pct)), true, false);
      healHero(boss.fine_heal);
    }
    if (boss.hp <= 0 || hero.hp <= 0) return;
    attackSummons();
    if (boss.hp <= 0 || hero.hp <= 0) return;
    const poisonStartTick = talent("poison_start_tick");
    if (poisonStartTick > 0 && boss.poison > 0) {
      dealBossDamage(Math.max(1, Math.round(boss.poison * poisonStartTick)), true, false);
      if (boss.hp <= 0) return;
    }
    const skipEnemySummons = hero.skip_enemy_turn > 0;
    bossTurn();
    if (boss.hp <= 0 || hero.hp <= 0) return;
    if (!skipEnemySummons) {
      for (const summon of state.enemy_summons.slice()) {
        if (summon.hp <= 0) continue;
        if (summon.stun_turns > 0) {
          summon.stun_turns -= 1;
          continue;
        }
        if (summon.atk > 0) takeHeroDamage(summon.atk, false);
        if (summon.hp > 0) {
          if (summonTag(summon, "poison")) applyHeroDebuff("poison", summon.value || 1);
          if (summonTag(summon, "burn")) applyHeroDebuff("burn", summon.value || 1);
        }
        if (hero.hp <= 0) return;
      }
    }
    if (hero.reflect_turns > 0) {
      hero.reflect_turns -= 1;
      if (hero.reflect_turns <= 0) hero.reflect_pct = 0;
    }
    hero.team_damage_reduction_next = 0;
    if (boss.buff_ban_turns > 0) boss.buff_ban_turns -= 1;
    state.last_played = "";
    hero.energy = Math.max(1, hero.energy_per_turn + hero.bonus_energy_next - hero.energy_penalty_next);
    hero.bonus_energy_next = 0;
    hero.energy_penalty_next = 0;
    if (state.turns % 3 === 0) {
      hero.energy += Math.max(0, itemNumber(state.items, "energy_every_3") + talent("every3_energy"));
    }
    hero.combo = 0;
    (state as Record<string, any>).bet_used_turn = false;
    if (hero.block_retain_next > 0) hero.block_retain_next = 0;
    else hero.block = Math.max(0, itemNumber(state.items, "block_per_turn"));
    if (hero.evade_turns > 0) hero.evade_turns -= 1;
    if (hero.debuff_immune_turns > 0) hero.debuff_immune_turns -= 1;
    if (hero.weak_turns > 0) hero.weak_turns -= 1;
    if (hero.vuln_turns > 0) hero.vuln_turns -= 1;
    if (hero.depression_turns > 0) hero.depression_turns -= 1;
    if (hero.pohuism > 0) hero.pohuism -= 1;
    if (boss.frost_turns > 0) boss.frost_turns -= 1;
    if (boss.evade_turns > 0) boss.evade_turns -= 1;
    if (boss.weak_turns > 0) boss.weak_turns -= 1;
    if (boss.vuln_turns > 0) boss.vuln_turns -= 1;
    const drawCount = Math.max(2, 4 - hero.hand_penalty_next);
    hero.hand_penalty_next = 0;
    drawCards(state, drawCount, roll);
  };

  while (actionIndex < actions.length && boss.hp > 0 && hero.hp > 0) {
    const record = actions[actionIndex];
    actionIndex += 1;
    const action = record?.action;
    if (!action) return unsupported("malformed_action");
    currentRolls = Array.isArray(record.rolls) ? record.rolls : [];
    // Score submissions always use the server-issued seed. Client rolls remain
    // supported for reducer fixtures and legacy offline tooling only.
    currentHasRolls = !options.trustedRng && record.has_rolls === true;
    currentTutorial = record.tutorial === true ? true : record.tutorial === false ? false : tutorial;
    rollIndex = 0;
    rollError = false;
    state.blocked = 0;
    if (action.type === "end") {
      endTurn();
      if (rollError) return unsupported("rng_rolls_missing");
      continue;
    }
    if (action.type === "ult") {
      const ultError = useUltimate();
      if (ultError) return unsupported(ultError);
      if (rollError) return unsupported("rng_rolls_missing");
      continue;
    }
    if (action.type === "ally") {
      const allyError = resolveAllyAction(String(action.ally || ""), String(action.skill || ""));
      if (allyError) return unsupported(allyError);
      if (rollError) return unsupported("rng_rolls_missing");
      continue;
    }
    if (action.type === "swap") {
      const targetHero = String(action.hero || "").trim();
      if (!targetHero) return unsupported("swap_hero_required");
      if (sState.swap_used_turn === state.turns) return unsupported("swap_already_used");
      if (!rotateTeamHero(false, targetHero)) return unsupported("swap_unavailable");
      sState.swap_used_turn = state.turns;
      continue;
    }
    if (action.type !== "play") return unsupported("action_not_supported");
    const card = String(action.card || "");
    state.target_summon_id = typeof action.target_summon_id === "string" ? action.target_summon_id.slice(0, 64) : "";
    const at = state.hand.indexOf(card);
    if (at < 0) return unsupported("card_not_in_hand");
    const def = cardDef(card);
    const st = cardStats(card, int(state.card_levels[card], 1));
    if (!def || !st) return unsupported("card_not_supported");
    if (state.cooldowns[card] > 0) return unsupported("card_on_cooldown");
    const baseCost = int(def.cost) + hero.card_tax - Math.max(0, state.cost_mods[card] || 0);
    const discount = talent("cost2_discount") > 0 && !state.cost2_used && baseCost >= 2 ? 1 : 0;
    const cost = Math.max(0, baseCost - discount);
    if (hero.energy < cost) return unsupported("not_enough_energy");
    hero.energy -= cost;
    if (discount) state.cost2_used = true;
    if (hero.id === "artem") {
      hero.pohuism = Math.min(100, (hero.pohuism || 0) + 12);
      if (hero.pohuism >= 100) {
        hero.pohuism = 0;
        dealBossDamage(22, true, false);
        gainHeroBlock(12);
      }
    }
    hero.card_tax = 0;
    state.hand.splice(at, 1);
    if (!def.exhaust) state.discard_pile.push(card);
    hero.combo += 1;
    hero.rage = Math.min(100, hero.rage + Math.round(3 * (1 + talent("rage_mult"))));
    const baseCd = Math.max(0, int(st.cooldown ?? def.cooldown));
    if (baseCd > 0) {
      const cdCut = (baseCd >= 3
        ? Math.max(0, itemNumber(state.items, "cd_reduce_high")) + Math.round(talent("card_max_cd_reduce"))
        : 0)
        + (String(def.rarity || "") === "legendary" ? Math.round(talent("leg_cd_reduce")) : 0);
      state.cooldowns[card] = Math.max(1, baseCd - cdCut);
    }

    const previousPlayed = state.last_played;
    const activePair = Boolean(previousPlayed && previousPlayed !== card
      && SYNERGY_PAIRS.some((pair) => (pair.a === previousPlayed && pair.b === card) || (pair.a === card && pair.b === previousPlayed)));
    const hadShield = boss.block > 0;
    const critBeforeHit = card === "leg_biysk_queen" && Number(st.crit_next) > 0;
    if (critBeforeHit) hero.crit_next = Math.max(hero.crit_next, Number(st.crit_next));
    if (st.strip_all_shield) boss.block = 0;
    if (Number(st.strip_pct) > 0) boss.block = Math.max(0, boss.block - Math.round(boss.block * Number(st.strip_pct)));
    if (card === "steal_plates") {
      const stolen = boss.block;
      boss.block = 0;
      gainHeroBlock(stolen);
    }
    let mainDealt = 0;
    if (Number(st.dmg) > 0 || Number(st.dmg_per_played) > 0 || Number(st.dmg_from_dots) > 0 || Number(st.shield_to_dmg_pct) > 0 || st.base) {
      let raw = Number(st.dmg || 0);
      raw += Math.round(Number(st.shield_to_dmg_pct || 0) * hero.block);
      raw += Math.round(Number(st.dmg_per_played || 0) * Math.max(0, hero.combo - 1));
      raw += Number(st.dmg_from_dots || 0) ? boss.poison + boss.burn : 0;
      if (st.base) {
        const ratingScale = boss.is_creep ? Math.max(1, boss.stage) : boss.rating;
        raw = Number(st.base) + Math.round(Number(st.mult || 1) * ratingScale);
      }
      const hits = Math.max(1, int(st.hits, 1));
      const pierce = Boolean(st.pierce) || card === "fact" || card === "tarelochnitsa";
      for (let i = 0; i < hits; i += 1) {
        if (st.lightning) mainDealt += lightningDamage(raw);
        else {
          mainDealt += dealBossDamage(
            raw,
            pierce,
            true,
            Boolean(st.crit_if_no_shield && boss.block === 0),
            Number(st.crit || 0),
          );
        }
      }
    }
    if (activePair && Number(st.repeat_if_synergy) > 0 && mainDealt > 0 && boss.hp > 0) {
      const frac = Math.min(1, Number(st.repeat_if_synergy));
      dealBossDamage(Math.max(1, Math.round(mainDealt * frac)), Boolean(st.pierce), true);
    }
    if (Number(st.block) > 0) gainHeroBlock(Math.max(0, int(st.block)));
    if (Number(st.heal) > 0) healHero(int(st.heal));
    if (Number(st.energy) > 0) hero.energy += int(st.energy);
    let drawn: string[] = [];
    if (Number(st.draw) > 0) drawn = drawCards(state, int(st.draw), roll);
    if (card === "u_ruslan_exam") {
      for (const id of drawn) state.cost_mods[id] = Math.max(state.cost_mods[id] || 0, 1);
      const allyCd = Math.max(0, int(st.ally_cd_reduce, 1));
      for (const ally of Object.values(state.allies)) {
        if (ally.cd > 0) ally.cd = Math.max(0, ally.cd - allyCd);
      }
    }
    if (Number(st.rage) > 0) hero.rage = Math.min(100, hero.rage + int(st.rage));
    if (Number(st.self_dmg) > 0) hero.hp = Math.max(0, hero.hp - int(st.self_dmg));
    if (st.cleanse) cleanseHero();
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
    // `fact` primes crit only below half HP; its generic field must not fire on play.
    if (!critBeforeHit && card !== "fact" && Number(st.crit_next) > 0) {
      hero.crit_next = Math.max(hero.crit_next, Number(st.crit_next));
    }
    if (st.guaranteed_crit) hero.crit_next = 1;
    if (Number(st.crit_turns) > 0) {
      hero.crit_buff_turns = Math.max(hero.crit_buff_turns, int(st.crit_turns));
      hero.crit_buff_pct = Math.max(hero.crit_buff_pct, Number(st.crit_pct || 0.2));
    }
    if (Number(st.energy_if_debuff) > 0 && bossIsDebuffed()) hero.energy += int(st.energy_if_debuff);
    if (Number(st.stun) > 0 && boss.hp > 0 && roll() < Number(st.stun)) tryStunBoss();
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
    if (card === "iron_nerves" && Number(st.reflect) > 0) {
      // Card data stores reflect duration in turns; the effect itself is 50%.
      hero.reflect_turns = Math.max(hero.reflect_turns, int(st.reflect, 1));
      hero.reflect_pct = Math.max(hero.reflect_pct, 0.5);
    } else if (Number(st.reflect) > 0) {
      hero.reflect_turns = Math.max(hero.reflect_turns, 1);
      hero.reflect_pct = Math.max(hero.reflect_pct, Number(st.reflect) || 0.5);
    }
    if (Number(st.cd_reduce) > 0) reduceCooldowns(int(st.cd_reduce), false);
    if (Number(st.cd_reduce_all) > 0) reduceCooldowns(int(st.cd_reduce_all), true);
    if (st.summon) spawnSummon(st.summon);
    if (st.summon_buff) buffSummons(st.summon_buff);
    if (st.summon_attack) attackSummons();
    if (Number(st.heal_summons) > 0) healSummons(int(st.heal_summons));
    if (activePair) applySynergyBonus(SYNERGY_PAIRS.find((pair) => (
      (pair.a === previousPlayed && pair.b === card) || (pair.a === card && pair.b === previousPlayed)
    ))?.bonus || {}, mainDealt);
    triggerCategorySynergy(String(def.type || ""));
    state.last_played = card;
    if (boss.hp > 0 && boss.mechanic?.id === "gossip_vuln" && hero.combo === Number(boss.mechanic.val || 3)) {
      hero.vuln_turns = Math.max(hero.vuln_turns, 1);
    }
    if (card === "fact" && Number(st.hp_pct) > 0 && boss.hp <= boss.max_hp * Number(st.hp_pct)) {
      hero.crit_next = Math.max(hero.crit_next, Number(st.crit_next || 0.6));
    }
    if (hero.hp <= 0 && boss.hp > 0) rotateTeamHero(true);
    if (rollError) return unsupported("rng_rolls_missing");
  }

  if (boss.hp <= 0) result = { supported: true, winner: "hero", turns: state.turns, damage: state.damage, hero_hp: hero.hp, boss_hp: boss.hp, log: state.log };
  else if (hero.hp <= 0) result = { supported: true, winner: "boss", turns: state.turns, damage: state.damage, hero_hp: hero.hp, boss_hp: boss.hp, log: state.log };
  else result = { supported: false, reason: "battle_not_finished", winner: "none", turns: state.turns, damage: state.damage, hero_hp: hero.hp, boss_hp: boss.hp, log: state.log };
  return {
    ...result,
    snapshot: {
      hero: { ...hero },
      boss: { ...boss },
      hand: state.hand.slice(),
      draw_pile: state.draw_pile.slice(),
      discard_pile: state.discard_pile.slice(),
      card_levels: { ...state.card_levels },
      items: state.items.slice(),
      cooldowns: { ...state.cooldowns },
      allies: Object.fromEntries(Object.entries(state.allies).map(([id, ally]) => [id, { ...ally }])),
      summons: state.summons.map((s) => ({ ...s })),
      enemy_summons: state.enemy_summons.map((s) => ({ ...s })),
      turns: state.turns,
      damage: state.damage,
      blocked: state.blocked,
      last_played: state.last_played,
      ...(setup.act_id ? { act_id: String(setup.act_id) } : {}),
      ...(setup.secret_boss_id ? { secret_boss_id: String(setup.secret_boss_id) } : {}),
      ...(boss.id === "super_ex" ? { super_stage: Math.max(1, Number((state as Record<string, any>).super_stage || 1)) } : {}),
      ...((state as Record<string, any>).active_env_mod ? { active_env_mod: (state as Record<string, any>).active_env_mod } : {}),
    },
  };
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
