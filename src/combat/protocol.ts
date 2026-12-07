import { baseGameConfig } from "../game/config";
import type { Env } from "../env";
import { signGameToken, verifyGameToken } from "../lib/token";
import { registerCombatTicket } from "../db/combat";
import type { CombatAction, CombatSetup } from "./sim";

export const COMBAT_PROTOCOL_VERSION = 3;
// Bump whenever reducer semantics change so old tickets cannot be scored under
// a different implementation.
export const COMBAT_SIM_VERSION = 21;
const TICKET_TYPE = "combat_ticket";
const TICKET_MAX_AGE_SEC = 6 * 60 * 60;
const MAX_ACTIONS = 1000;
const MAX_STAT = 1_000_000;
const MAX_ENERGY = 100;
const MAX_HAND = 6;
const MAX_ITEMS = 14;

export interface CombatTicket {
  typ: typeof TICKET_TYPE;
  v: number;
  uid: number;
  run_id: string;
  battle_id: string;
  mode: string;
  stage: number;
  difficulty: number;
  hero: string;
  sim: number;
  cfg: string;
  ts?: number;
}

export interface CombatPayload {
  ticket: string;
  run_id: string;
  battle_id: string;
  setup: CombatSetup;
  actions: Array<{ action: CombatAction; rolls: number[]; has_rolls?: boolean; tutorial?: boolean }>;
  claimed: {
    battle_damage: number;
    battle_turns: number;
    won: boolean;
  };
}

let cachedConfigTag = "";
export function combatConfigTag(): string {
  if (cachedConfigTag) return cachedConfigTag;
  const text = JSON.stringify(baseGameConfig());
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  cachedConfigTag = (hash >>> 0).toString(16).padStart(8, "0");
  return cachedConfigTag;
}

function cleanId(raw: unknown, max = 64): string {
  return String(raw || "").trim().slice(0, max);
}

/** FNV-1a is enough for comparing retries of the same client payload. */
export function hashCombatValue(value: unknown): string {
  const text = JSON.stringify(value ?? null);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function int(raw: unknown, fallback = 0): number {
  const n = Math.trunc(Number(raw));
  return Number.isFinite(n) ? n : fallback;
}

function bounded(raw: unknown, min: number, max: number): number | null {
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export async function issueCombatTicket(
  env: Env,
  args: {
    userId: number;
    runId: string;
    battleId: string;
    mode: string;
    stage: number;
    difficulty: number;
    hero: string;
  },
): Promise<{ ticket: string; payload: CombatTicket }> {
  const rngSeed = [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const payload: CombatTicket = {
    typ: TICKET_TYPE,
    v: COMBAT_PROTOCOL_VERSION,
    uid: int(args.userId),
    run_id: cleanId(args.runId),
    battle_id: cleanId(args.battleId),
    mode: cleanId(args.mode, 16),
    stage: int(args.stage),
    difficulty: int(args.difficulty),
    hero: cleanId(args.hero, 32),
    sim: COMBAT_SIM_VERSION,
    cfg: combatConfigTag(),
  };
  const ticket = await signGameToken(payload as unknown as Record<string, unknown>, env.BOT_TOKEN);
  await registerCombatTicket(env, {
    userId: payload.uid,
    runId: payload.run_id,
    battleId: payload.battle_id,
    ticketHash: hashCombatValue(ticket),
    mode: payload.mode,
    stage: payload.stage,
    difficulty: payload.difficulty,
    hero: payload.hero,
    rngSeed,
  });
  // The seed is stored only in D1 and is never returned to a caller.
  return { ticket, payload };
}

export async function verifyCombatTicket(env: Env, raw: unknown): Promise<CombatTicket | null> {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return null;
  const data = await verifyGameToken(raw, env.BOT_TOKEN, TICKET_MAX_AGE_SEC);
  if (!data || data.typ !== TICKET_TYPE || int(data.v) !== COMBAT_PROTOCOL_VERSION) return null;
  if (!int(data.uid) || !cleanId(data.run_id) || !cleanId(data.battle_id)) return null;
  if (int(data.sim) !== COMBAT_SIM_VERSION) return null;
  return data as unknown as CombatTicket;
}

function parseSetup(raw: unknown): CombatSetup | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const s = raw as Record<string, any>;
  if (!s.hero || typeof s.hero !== "object" || Array.isArray(s.hero)) return null;
  if (!s.boss || typeof s.boss !== "object" || Array.isArray(s.boss)) return null;
  const hero = s.hero as Record<string, any>;
  const boss = s.boss as Record<string, any>;
  if (!cleanId(hero.id || "tanya")) return null;
  if (!cleanId(boss.id)) return null;
  // These are client-supplied, so reject values that could turn a replay into a
  // free damage engine (negative HP, 1000 energy, million-HP cards, etc.).
  const heroHp = bounded(hero.hp, 0, MAX_STAT);
  const heroMaxHp = bounded(hero.max_hp, 1, MAX_STAT);
  const bossHp = bounded(boss.hp, 0, MAX_STAT);
  const bossMaxHp = bounded(boss.max_hp, 1, MAX_STAT);
  if (heroHp === null || heroMaxHp === null || heroHp > heroMaxHp) return null;
  if (bossHp === null || bossMaxHp === null || bossHp > bossMaxHp) return null;
  const heroEnergy = bounded(hero.energy, 0, MAX_ENERGY);
  const heroEnergyPerTurn = bounded(hero.energy_per_turn, 0, 20);
  const heroBlock = bounded(hero.block ?? 0, 0, MAX_STAT);
  const heroRage = bounded(hero.rage ?? 0, 0, 100);
  const heroCombo = bounded(hero.combo ?? 0, 0, 50);
  const heroCritNext = bounded(hero.crit_next ?? 0, 0, 1);
  const heroCritBuffTurns = bounded(hero.crit_buff_turns ?? 0, 0, 100);
  const heroCritBuffPct = bounded(hero.crit_buff_pct ?? 0, 0, 2);
  const heroCritChance = bounded(hero.crit_chance_bonus ?? 0, 0, 1);
  const heroCritDamage = bounded(hero.crit_dmg_bonus ?? 0, 0, 5);
  const heroAtkTransfer = bounded(hero.atk_transfer ?? 0, 0, MAX_STAT);
  const heroSkip = bounded(hero.skip_enemy_turn ?? 0, 0, 10);
  const heroDmgBuffPct = bounded(hero.hero_dmg_buff_pct ?? 0, 0, 2);
  const heroDmgBuffTurns = bounded(hero.hero_dmg_buff_turns ?? 0, 0, 100);
  const heroPohuism = bounded(hero.pohuism ?? 0, 0, 100);
  if ([heroEnergy, heroEnergyPerTurn, heroBlock, heroRage, heroCombo, heroCritNext,
    heroCritBuffTurns, heroCritBuffPct, heroCritChance, heroCritDamage, heroAtkTransfer,
    heroSkip, heroDmgBuffPct, heroDmgBuffTurns, heroPohuism].some((value) => value === null)) return null;
  const bossBlock = bounded(boss.block ?? 0, 0, MAX_STAT);
  const bossAtk = bounded(boss.atk ?? 0, 0, MAX_STAT);
  const bossAtkBonus = bounded(boss.atk_bonus ?? 0, -MAX_STAT, MAX_STAT);
  const bossTempAtk = bounded(boss.temp_atk_bonus ?? 0, -MAX_STAT, MAX_STAT);
  const bossRating = bounded(boss.rating ?? 0, 0, 12);
  const bossStage = bounded(boss.stage ?? 0, 0, 12);
  const bossStunResist = bounded(boss.stun_resist ?? 0, 0, 1);
  if ([bossBlock, bossAtk, bossAtkBonus, bossTempAtk, bossRating, bossStage, bossStunResist]
    .some((value) => value === null)) return null;
  if (!Array.isArray(boss.moves) || boss.moves.length > 12) return null;
  const list = (value: unknown, max: number): string[] | null => {
    if (!Array.isArray(value) || value.length > max) return null;
    const out = value.map((item) => cleanId(item));
    return out.some((item) => !item) ? null : out;
  };
  const tags = (value: unknown): string[] => {
    const out: string[] = [];
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 8)) {
        const tag = cleanId(item);
        if (tag) out.push(tag);
      }
    } else if (value && typeof value === "object") {
      for (const [key, active] of Object.entries(value as Record<string, unknown>).slice(0, 8)) {
        const tag = cleanId(key);
        if (tag && active) out.push(tag);
      }
    }
    return out;
  };
  const enemySummons: NonNullable<CombatSetup["enemy_summons"]> = [];
  if (s.enemy_summons != null) {
    if (!Array.isArray(s.enemy_summons) || s.enemy_summons.length > 4) return null;
    for (const item of s.enemy_summons) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const row = item as Record<string, any>;
      const id = cleanId(row.id);
      if (!id) return null;
      enemySummons.push({
        id,
        name: cleanId(row.name, 120),
        atk: int(row.atk),
        hp: int(row.hp),
        max_hp: int(row.max_hp),
        tags: tags(row.tags),
        value: int(row.value),
        deathrattle_dmg: int(row.deathrattle_dmg),
      });
    }
  }
  const startSummons: NonNullable<CombatSetup["start_summons"]> = [];
  if (s.start_summons != null) {
    if (!Array.isArray(s.start_summons) || s.start_summons.length > 4) return null;
    for (const item of s.start_summons) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const row = item as Record<string, any>;
      const id = cleanId(row.id);
      if (!id) return null;
      startSummons.push({
        id,
        name: cleanId(row.name, 120),
        atk: int(row.atk),
        hp: int(row.hp),
        max_hp: int(row.max_hp),
        tags: tags(row.tags),
        value: int(row.value),
        deathrattle_dmg: int(row.deathrattle_dmg),
      });
    }
  }
  const deck = list(s.deck, 40);
  const hand = list(s.hand, MAX_HAND);
  const drawPile = list(s.draw_pile, 40);
  const discardPile = list(s.discard_pile, 40);
  const items = list(s.items ?? [], MAX_ITEMS);
  if (!deck || !hand || !drawPile || !discardPile || !items) return null;
  // The client snapshot is taken at the start of a battle: hand, draw pile and
  // discard pile must add up to the same deck, and an item list is a set.
  const deckCounts = new Map<string, number>();
  for (const id of deck) deckCounts.set(id, (deckCounts.get(id) || 0) + 1);
  const seenCounts = new Map<string, number>();
  for (const id of [...hand, ...drawPile, ...discardPile]) {
    const count = (seenCounts.get(id) || 0) + 1;
    if (count > (deckCounts.get(id) || 0)) return null;
    seenCounts.set(id, count);
  }
  if (hand.length + drawPile.length + discardPile.length !== deck.length) return null;
  if (new Set(items).size !== items.length) return null;
  if (!s.card_levels || typeof s.card_levels !== "object" || Array.isArray(s.card_levels)) return null;
  const levels: Record<string, number> = {};
  const levelEntries = Object.entries(s.card_levels as Record<string, unknown>);
  if (levelEntries.length > 40) return null;
  for (const [id, level] of levelEntries) {
    const key = cleanId(id);
    const n = int(level, 0);
    if (!key || n < 1 || n > 10) return null;
    levels[key] = n;
  }
  const allyLevels: Record<string, number> = {};
  if (s.ally_levels != null) {
    if (typeof s.ally_levels !== "object" || Array.isArray(s.ally_levels)) return null;
    const entries = Object.entries(s.ally_levels as Record<string, unknown>);
    if (entries.length > 6) return null;
    for (const [id, level] of entries) {
      const key = cleanId(id);
      const n = int(level, 0);
      if (!key || n < 1 || n > 10) return null;
      allyLevels[key] = n;
    }
  }
  const allyCharge: Record<string, number> = {};
  if (s.ally_charge != null && typeof s.ally_charge === "object" && !Array.isArray(s.ally_charge)) {
    for (const [id, ch] of Object.entries(s.ally_charge as Record<string, unknown>).slice(0, 6)) {
      const key = cleanId(id);
      if (key) allyCharge[key] = Math.max(0, Math.min(3, int(ch, 0)));
    }
  }
  const allySympathyMult: Record<string, number> = {};
  if (s.ally_sympathy_mult != null && typeof s.ally_sympathy_mult === "object" && !Array.isArray(s.ally_sympathy_mult)) {
    for (const [id, mult] of Object.entries(s.ally_sympathy_mult as Record<string, unknown>).slice(0, 6)) {
      const key = cleanId(id);
      const v = Number(mult);
      if (key && Number.isFinite(v)) allySympathyMult[key] = Math.max(0.75, Math.min(1.5, v));
    }
  }
  const allySympathyTier: Record<string, number> = {};
  if (s.ally_sympathy_tier != null && typeof s.ally_sympathy_tier === "object" && !Array.isArray(s.ally_sympathy_tier)) {
    for (const [id, t] of Object.entries(s.ally_sympathy_tier as Record<string, unknown>).slice(0, 6)) {
      const key = cleanId(id);
      const v = int(t, 3);
      if (key) allySympathyTier[key] = Math.max(1, Math.min(5, v));
    }
  }
  const teamRoster = Array.isArray(s.team_roster)
    ? s.team_roster.map((id) => cleanId(id, 32)).filter(Boolean).slice(0, 6)
    : undefined;
  const runRewardCards = Array.isArray(s.run_reward_cards)
    ? s.run_reward_cards.map((id) => cleanId(id, 48)).filter(Boolean).slice(0, 20)
    : undefined;
  const moves = Array.isArray(boss.moves) ? boss.moves.slice(0, 12) : [];
  return {
    seed: 0,
    hero: {
      id: cleanId(hero.id || "tanya", 32),
      hp: int(hero.hp),
      max_hp: int(hero.max_hp),
      energy: int(hero.energy),
      energy_per_turn: int(hero.energy_per_turn, 3),
      block: int(hero.block),
      rage: int(hero.rage),
      combo: int(hero.combo),
      crit_next: Number(hero.crit_next) || 0,
      crit_buff_turns: int(hero.crit_buff_turns),
      crit_buff_pct: Number(hero.crit_buff_pct) || 0,
      crit_chance_bonus: Number(hero.crit_chance_bonus) || 0,
      crit_dmg_bonus: Number(hero.crit_dmg_bonus) || 0,
      atk_transfer: int(hero.atk_transfer),
      skip_enemy_turn: int(hero.skip_enemy_turn),
      hero_dmg_buff_pct: Number(hero.hero_dmg_buff_pct) || 0,
      hero_dmg_buff_turns: int(hero.hero_dmg_buff_turns),
      pohuism: int(hero.pohuism),
    },
    boss: {
      id: cleanId(boss.id, 64),
      name: cleanId(boss.name, 120),
      hp: int(boss.hp),
      max_hp: int(boss.max_hp),
      block: int(boss.block),
      atk: int(boss.atk),
      atk_bonus: int(boss.atk_bonus),
      temp_atk_bonus: int(boss.temp_atk_bonus),
      rating: int(boss.rating),
      stage: int(boss.stage),
      is_creep: Boolean(boss.is_creep),
      stun_resist: Number(boss.stun_resist) || 0,
      moves: moves as CombatSetup["boss"]["moves"],
      phase2: boss.phase2 && typeof boss.phase2 === "object" ? boss.phase2 : null,
      mechanic: boss.mechanic && typeof boss.mechanic === "object" ? boss.mechanic : null,
    },
    deck,
    hand,
    draw_pile: drawPile,
    discard_pile: discardPile,
    card_levels: levels,
    items,
    enemy_summons: enemySummons,
    start_summons: startSummons,
    last_played: cleanId(s.last_played) || null,
    ally_levels: allyLevels,
    ally_charge: allyCharge,
    ally_sympathy_mult: allySympathyMult,
    ally_sympathy_tier: allySympathyTier,
    solo_mode: Boolean(s.solo_mode),
    team_roster: teamRoster,
    act_id: s.act_id ? cleanId(s.act_id, 32) : undefined,
    run_reward_cards: runRewardCards,
    hardmode_tier: s.hardmode_tier != null ? Math.max(0, Math.min(5, int(s.hardmode_tier, 0))) : undefined,
    secret_boss_id: s.secret_boss_id ? cleanId(s.secret_boss_id, 48) : undefined,
    tutorial: Boolean(s.tutorial),
  };
}

export function parseCombatPayload(raw: unknown): { ok: true; payload: CombatPayload } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "malformed" };
  const c = raw as Record<string, any>;
  const ticket = typeof c.ticket === "string" ? c.ticket : "";
  const runId = cleanId(c.run_id);
  const battleId = cleanId(c.battle_id);
  if (!ticket || !runId || !battleId) return { ok: false, reason: "malformed" };
  if (!Array.isArray(c.actions) || !c.actions.length || c.actions.length > MAX_ACTIONS) {
    return { ok: false, reason: "malformed" };
  }
  const actions: CombatPayload["actions"] = [];
  for (const item of c.actions) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, reason: "malformed" };
    const row = item as Record<string, any>;
    const type = String(row.type || "");
    if (type !== "play" && type !== "end" && type !== "ult" && type !== "ally") {
      return { ok: false, reason: "unsupported_action" };
    }
    let rolls: number[] = [];
    let hasRolls = false;
    if (row.rolls !== undefined) {
      if (!Array.isArray(row.rolls) || row.rolls.length > 300) return { ok: false, reason: "malformed" };
      rolls = [];
      for (const value of row.rolls) {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0 || n > 1) return { ok: false, reason: "malformed" };
        rolls.push(n);
      }
      hasRolls = true;
    }
    const action: CombatAction = type === "play"
      ? {
          type: "play",
          card: cleanId(row.card),
          ...(row.target_summon_id ? { target_summon_id: cleanId(row.target_summon_id, 64) } : {}),
        }
      : type === "ult"
        ? { type: "ult" }
        : type === "ally"
          ? { type: "ally", ally: cleanId(row.ally), skill: cleanId(row.skill) }
          : { type: "end" };
    if (action.type === "play" && !action.card) return { ok: false, reason: "malformed" };
    if (action.type === "ally" && (!action.ally || !action.skill)) return { ok: false, reason: "malformed" };
    const tutorial = row.tutorial === true ? true : row.tutorial === false ? false : undefined;
    actions.push({ action, rolls, has_rolls: hasRolls, ...(tutorial === undefined ? {} : { tutorial }) });
  }
  if (!c.claimed || typeof c.claimed !== "object" || Array.isArray(c.claimed)) {
    return { ok: false, reason: "malformed" };
  }
  const claimed = c.claimed as Record<string, any>;
  const battleDamage = int(claimed.battle_damage, -1);
  const battleTurns = int(claimed.battle_turns, -1);
  if (battleDamage < 0 || battleDamage > 999999 || battleTurns < 0 || battleTurns > 9999) {
    return { ok: false, reason: "malformed" };
  }
  const setup = parseSetup(c.setup);
  if (!setup) return { ok: false, reason: "malformed" };
  return {
    ok: true,
    payload: {
      ticket,
      run_id: runId,
      battle_id: battleId,
      setup,
      actions,
      claimed: { battle_damage: battleDamage, battle_turns: battleTurns, won: Boolean(claimed.won) },
    },
  };
}
