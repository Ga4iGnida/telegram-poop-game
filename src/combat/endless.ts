import type { Env } from "../env";
import { baseGameConfig } from "../game/config";
import { getGameDeck } from "../db/scores";
import { getPlayerCards } from "../db/shop";
import { batch, first, jparse, run, stmt } from "../db/client";
import { battleRolls } from "./battle";
import { combatItemSupport } from "./sim";

export const ENDLESS_NODES_PER_CYCLE = 5;

type AnyObj = Record<string, any>;

export interface RunCombatState {
  rage?: number;
  cooldowns?: Record<string, number>;
  ally_cd?: Record<string, number>;
  pending_rage?: number;
  pending_cd_reset?: number;
  risk_buff?: { pct: number; turns: number; token?: string } | null;
}

export interface EndlessRouteRow {
  user_id: number;
  run_id: string;
  hero: string;
  status: string;
  cycle: number;
  node_index: number;
  node_status: string;
  current_kind: string | null;
  current_node_json: string | null;
  offers_json: string | null;
  mutator_id: string | null;
  tokens: number;
  hero_hp: number;
  hero_max_hp: number;
  buffs_json: string;
  combat_state_json: string;
  deck_json: string;
  deck_levels_json: string;
  items_json: string;
  last_event_json: string;
  rng_seed: string;
  rng_counter: number;
  state_version: number;
  active_battle_id: string | null;
  best_node: number;
  completed_nodes: number;
  battle_wins: number;
  total_damage: number;
}

export interface EndlessNode {
  kind: "wave" | "elite" | "boss" | "camp" | "trader" | "event";
  node_index: number;
  cycle: number;
  wave: number;
  encounter_id: string;
  boss?: AnyObj;
  start_summons?: AnyObj[];
  mutator_id?: string | null;
  tokens_award?: number;
  bought?: string[];
  last_purchase?: AnyObj;
}

export interface PublicEndlessRoute {
  run_id: string;
  hero: string;
  status: string;
  cycle: number;
  node_index: number;
  node_status: string;
  current_kind: string | null;
  node: EndlessNode | null;
  offers: Array<{ id: string; name: string; desc: string; icon: string }>;
  camp_preview?: ReturnType<typeof campOptions>;
  mutator: { id: string; name: string; desc: string; icon: string } | null;
  tokens: number;
  hero_hp: number;
  hero_max_hp: number;
  buffs: Record<string, number>;
  deck: string[];
  deck_levels: Record<string, number>;
  items: string[];
  last_event: AnyObj | null;
  best_node: number;
  completed_nodes: number;
  battle_wins: number;
  total_damage: number;
  state_version: number;
  risk_buff: { pct: number; turns: number; token?: string } | null;
}

function int(value: unknown, fallback = 0): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
}

function clean(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export function applyRunCombatState(setup: Record<string, any>, rawState: unknown): RunCombatState {
  const raw = typeof rawState === "string"
    ? jparse<Record<string, unknown>>(rawState, {})
    : (rawState && typeof rawState === "object" ? rawState as Record<string, unknown> : {});
  const routed = parseRunCombatState(raw);
  const pendingRage = Math.max(0, Number(routed.pending_rage) || 0);
  const cooldownReset = Boolean(routed.pending_cd_reset);
  setup.hero = { ...(setup.hero || {}) };
  const baseRage = Object.prototype.hasOwnProperty.call(raw, "rage")
    ? Number(routed.rage) || 0
    : 0;
  setup.hero.rage = Math.max(0, Math.min(100, baseRage + pendingRage));
  const cooldowns = cooldownReset
    ? {}
    : (Object.prototype.hasOwnProperty.call(raw, "cooldowns") ? routed.cooldowns : {});
  const allyCd = cooldownReset
    ? {}
    : (Object.prototype.hasOwnProperty.call(raw, "ally_cd") ? routed.ally_cd : {});
  if (cooldowns && typeof cooldowns === "object") setup.cooldowns = { ...cooldowns };
  if (allyCd && typeof allyCd === "object") setup.ally_cd = { ...allyCd };
  if (routed.risk_buff && routed.risk_buff.pct > 0 && routed.risk_buff.turns > 0) {
    setup.hero.hero_dmg_buff_pct = routed.risk_buff.pct;
    setup.hero.hero_dmg_buff_turns = routed.risk_buff.turns;
  }
  const { risk_buff: _riskBuff, ...rest } = routed;
  return {
    ...rest,
    rage: Number(setup.hero.rage) || 0,
    cooldowns: { ...(cooldowns || {}) },
    ally_cd: { ...(allyCd || {}) },
    pending_rage: 0,
    pending_cd_reset: 0,
  };
}

export function parseRunCombatState(raw: unknown): RunCombatState {
  const source = typeof raw === "string"
    ? jparse<AnyObj>(raw, {})
    : (raw && typeof raw === "object" ? raw as AnyObj : {});
  const map = (value: unknown) => Object.fromEntries(
    Object.entries(value && typeof value === "object" ? value as AnyObj : {})
      .map(([id, amount]) => [String(id).slice(0, 64), Math.max(0, Math.min(20, int(amount)))])
      .filter(([, amount]) => Number(amount) > 0),
  );
  return {
    rage: Math.max(0, Math.min(100, int(source.rage))),
    cooldowns: map(source.cooldowns),
    ally_cd: map(source.ally_cd),
    pending_rage: Math.max(0, Math.min(100, int(source.pending_rage))),
    pending_cd_reset: Math.max(0, Math.min(1, int(source.pending_cd_reset))),
    ...(source.risk_buff && typeof source.risk_buff === "object"
      ? {
          risk_buff: {
            pct: Math.max(0, Math.min(0.15, Number((source.risk_buff as AnyObj).pct) || 0)),
            turns: Math.max(0, Math.min(2, int((source.risk_buff as AnyObj).turns))),
            ...(String((source.risk_buff as AnyObj).token || "").trim()
              ? { token: String((source.risk_buff as AnyObj).token).trim().slice(0, 64) }
              : {}),
          },
        }
      : {}),
  };
}

function cfg(): AnyObj {
  return (baseGameConfig() as AnyObj).endless || {};
}

function cardMaxCopies(card: AnyObj): number {
  return Number(card?.cooldown || 0) > 0 ? 1 : 2;
}

function starterDeckSnapshot(config: AnyObj): string[] {
  const out: string[] = [];
  for (const [id, card] of Object.entries((config.cards || {}) as Record<string, AnyObj>)) {
    if (!card?.starter) continue;
    const copies = Math.max(1, Math.min(2, int(card.copies, 1)));
    for (let i = 0; i < copies; i += 1) out.push(id);
  }
  return out;
}

/**
 * The run snapshot is derived from the server-owned deck row, never from a
 * client-supplied list. Once written, later deck edits do not mutate this run.
 */
async function canonicalDeckForRun(
  env: Env,
  userId: number,
  heroId: string,
): Promise<{ deck: string[]; levels: Record<string, number> }> {
  const config = baseGameConfig() as AnyObj;
  const cardsCfg = (config.cards || {}) as Record<string, AnyObj>;
  const hero = ((config.heroes || {}) as Record<string, AnyObj>)[heroId] || {};
  const owned = await getPlayerCards(env, userId);
  const rawDeck = await getGameDeck(env, userId);
  const parsed = jparse<AnyObj | null>(rawDeck, null);

  const take: string[] = [];
  const seen = new Map<string, number>();
  const addCard = (rawId: unknown, allowLegendary = false) => {
    const id = String(rawId || "");
    const card = cardsCfg[id];
    if (!card || card.rarity === "unique") return;
    if (!allowLegendary && card.rarity === "legendary") return;
    if (!allowLegendary && take.length >= 10) return;
    if (!Object.hasOwn(owned, id) && !card.starter) return;
    const n = (seen.get(id) || 0) + 1;
    if (n > cardMaxCopies(card)) return;
    seen.set(id, n);
    take.push(id);
  };

  if (parsed && Array.isArray(parsed.cards)) {
    parsed.cards.forEach((id: unknown) => addCard(id));
    addCard(parsed.legendary, true);
    if (Number(hero.extra_legendary_slots || 0) >= 1) addCard(parsed.extraLegendary, true);
  }
  if (take.filter((id) => cardsCfg[id]?.rarity !== "legendary").length < 8) {
    take.length = 0;
    seen.clear();
    starterDeckSnapshot(config).forEach((id) => addCard(id));
  }

  const unique = Array.isArray(hero.unique_cards) ? hero.unique_cards : [];
  for (const raw of unique) {
    const id = String(raw?.id || "");
    if (!id || take.includes(id)) continue;
    take.push(id);
    seen.set(id, 1);
  }

  const levels: Record<string, number> = {};
  for (const id of take) {
    levels[id] = Math.max(1, Math.min(10, Math.trunc(Number(owned[id]) || 1)));
  }
  return { deck: take, levels };
}

async function hydrateRunSnapshot(env: Env, row: EndlessRouteRow): Promise<EndlessRouteRow> {
  if (jparse<string[]>(row.deck_json, []).length) return row;
  const snapshot = await canonicalDeckForRun(env, row.user_id, row.hero);
  await run(
    env,
    `UPDATE game_endless_runs
        SET deck_json = ?, deck_levels_json = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND run_id = ? AND (deck_json IS NULL OR deck_json = '[]')`,
    JSON.stringify(snapshot.deck),
    JSON.stringify(snapshot.levels),
    row.user_id,
    row.run_id,
  );
  return (await getEndlessRoute(env, row.user_id, row.run_id)) || row;
}

function branches(): AnyObj[] {
  return Array.isArray(cfg().branches) ? cfg().branches : [];
}

function mutators(): AnyObj[] {
  return Array.isArray(cfg().mutators) ? cfg().mutators : [];
}

function branchOffer(id: string): { id: string; name: string; desc: string; icon: string } | null {
  const b = branches().find((x) => String(x.id) === id);
  if (!b) return null;
  return {
    id: String(b.id),
    name: String(b.name || b.id),
    desc: String(b.desc || ""),
    icon: `/game/assets/endless/endless_${id === "event" ? "boss" : id}.png`,
  };
}

function routeMutator(id: string | null | undefined): { id: string; name: string; desc: string; icon: string } | null {
  const m = mutators().find((x) => String(x.id) === String(id || ""));
  if (!m) return null;
  return { id: String(m.id), name: String(m.name || m.id), desc: String(m.desc || ""), icon: String(m.icon || "") };
}

function publicRoute(row: EndlessRouteRow): PublicEndlessRoute {
  const offers = jparse<Array<{ id: string }>>(row.offers_json, [])
    .map((o) => branchOffer(String(o.id)))
    .filter((o): o is { id: string; name: string; desc: string; icon: string } => Boolean(o));
  const node = jparse<EndlessNode | null>(row.current_node_json, null);
  const deck = jparse<string[]>(row.deck_json, []).filter((id) => typeof id === "string");
  const levels = jparse<Record<string, number>>(row.deck_levels_json, {});
  const showCamp = row.node_status === "offers" ? offers.some(o => o.id === "camp")
    : row.node_status === "active" && node?.kind === "camp";
  return {
    run_id: row.run_id,
    hero: row.hero,
    status: row.status,
    cycle: int(row.cycle, 1),
    node_index: int(row.node_index),
    node_status: row.node_status,
    current_kind: row.current_kind || null,
    node,
    offers,
    mutator: routeMutator(row.mutator_id),
    tokens: int(row.tokens),
    hero_hp: int(row.hero_hp),
    hero_max_hp: int(row.hero_max_hp, 1),
    buffs: jparse<Record<string, number>>(row.buffs_json, {}),
    deck,
    deck_levels: levels,
    ...(showCamp ? { camp_preview: campOptions(int(row.hero_hp), int(row.hero_max_hp, 1), deck, levels, row.hero) } : {}),
    items: jparse<string[]>(row.items_json, []).filter((id) => typeof id === "string"),
    last_event: jparse<AnyObj | null>(row.last_event_json, null),
    best_node: int(row.best_node),
    completed_nodes: int(row.completed_nodes),
    battle_wins: int(row.battle_wins),
    total_damage: int(row.total_damage),
    state_version: int(row.state_version),
    risk_buff: parseRunCombatState(row.combat_state_json).risk_buff || null,
  };
}

function randomSeedHex(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function routeRolls(seed: string, runId: string, counter: number): Promise<number[]> {
  return battleRolls(seed, `endless-route:${runId}`, Math.max(0, counter));
}

function pickOffers(rolls: number[]): string[] {
  const pool = branches().map((b) => String(b.id));
  if (!pool.length) return ["wave"];
  const picked: string[] = [];
  let cursor = 0;
  while (picked.length < Math.min(3, pool.length)) {
    const value = rolls[cursor++ % Math.max(1, rolls.length)] ?? 0.5;
    const id = pool[Math.floor(value * pool.length) % pool.length];
    if (!picked.includes(id)) picked.push(id);
  }
  if (!picked.some((id) => id === "wave" || id === "elite")) picked[0] = "wave";
  return picked.slice(0, 3);
}

function nextMutator(cycle: number): string | null {
  const list = mutators();
  if (!list.length) return null;
  return String(list[(Math.max(1, cycle) - 1) % list.length].id);
}

function allBosses(config: AnyObj): AnyObj[] {
  const story = Array.isArray(config.bosses) ? config.bosses : [];
  const extra = Array.isArray(config.extra_bosses) ? config.extra_bosses : [];
  // Keep the familiar first-cycle boss, then introduce the two new encounters
  // before rotating through the rest of the story roster.
  return story.length ? [story[0], ...extra, ...story.slice(1)] : extra;
}

function flattenEncounterWaves(): Array<{ stage: AnyObj; isCreep: boolean; tpl: AnyObj }> {
  const config = baseGameConfig() as AnyObj;
  const out: Array<{ stage: AnyObj; isCreep: boolean; tpl: AnyObj }> = [];
  for (const stage of (Array.isArray(config.bosses) ? config.bosses : [])) {
    for (const creep of Array.isArray(stage.creeps) ? stage.creeps : []) {
      out.push({ stage, isCreep: true, tpl: creep });
    }
    out.push({ stage, isCreep: false, tpl: stage });
  }
  return out;
}

function scaleMoves(moves: AnyObj[], dmgScale: number): AnyObj[] {
  return moves.map((move) => ({
    ...move,
    dmg: Number(move.dmg) > 0 ? Math.max(1, Math.round(Number(move.dmg) * dmgScale)) : 0,
    block: Number(move.block) > 0 ? Math.round(Number(move.block) * dmgScale) : 0,
  }));
}

/**
 * Builds a node from the same templates and scaling rules as the legacy client.
 * This function is the sole source of Endless encounter content for v2 routes.
 */
function buildCombatNode(
  cycle: number,
  nodeIndex: number,
  kind: "wave" | "elite" | "boss",
  mutatorId: string | null,
  rolls: number[],
): EndlessNode {
  const config = baseGameConfig() as AnyObj;
  const waves = flattenEncounterWaves();
  if (!waves.length) throw new Error("endless_no_encounters");
  const wave = (cycle - 1) * ENDLESS_NODES_PER_CYCLE + nodeIndex + 1;
  let pick = waves[(wave - 1) % waves.length];
  let base = pick.tpl;
  let isCreep = pick.isCreep;
  let isElite = false;

  if (kind === "boss") {
    const bosses = allBosses(config);
    base = bosses[(cycle - 1) % Math.max(1, bosses.length)] || base;
    isCreep = false;
    pick = { stage: base, isCreep: false, tpl: base };
  } else if (kind === "elite") {
    isCreep = true;
    isElite = true;
  }

  const hpScale = kind === "boss" ? 1.6 + (cycle - 1) * 0.5
    : kind === "elite" ? 1.4 + (cycle - 1) * 0.45
      : 1 + (cycle - 1) * 0.35;
  const hpMul = kind === "elite" ? 0.6 : 1;
  const dmgScale = 1 + (cycle - 1) * 0.18 + (kind === "wave" ? 0 : 0.06);
  const scoreScale = 1 + (cycle - 1) * 0.25;
  const maxHp = Math.max(10, Math.round(Number(base.max_hp || 1) * hpMul * hpScale));
  const moves = scaleMoves(Array.isArray(base.moves) ? base.moves : [], dmgScale);
  const phase2 = base.phase2 ? {
    ...base.phase2,
    shield: Math.round((Number(base.phase2.shield) || 0) * dmgScale),
    extra_move: base.phase2.extra_move ? {
      ...base.phase2.extra_move,
      dmg: Number(base.phase2.extra_move.dmg) > 0
        ? Math.max(1, Math.round(Number(base.phase2.extra_move.dmg) * dmgScale))
        : 0,
      block: Number(base.phase2.extra_move.block) > 0
        ? Math.round(Number(base.phase2.extra_move.block) * dmgScale)
        : 0,
    } : null,
  } : null;

  const boss: AnyObj = {
    id: String(base.id || `endless_${kind}_${wave}`),
    name: String(base.name || base.id || "Бесконечный противник"),
    hp: maxHp,
    max_hp: maxHp,
    block: 0,
    atk: 0,
    atk_bonus: 0,
    temp_atk_bonus: 0,
    rating: Number(base.rating || 0),
    stage: 1,
    is_creep: isCreep,
    is_elite: isElite,
    stun_resist: Number(base.stun_resist || 0),
    moves,
    phase2,
    mechanic: base.mechanic || null,
    subtitle: base.subtitle || "",
    intro: base.intro || "",
    avatar: base.avatar || "",
  };

  const summons: AnyObj[] = [];
  const rawStartSummons = Array.isArray(base.start_summons)
    ? base.start_summons
    : (Array.isArray(base.startSummons) ? base.startSummons : []);
  for (const raw of rawStartSummons) {
    summons.push({
      ...raw,
      hp: Math.max(1, Math.round((Number(raw.hp) || 1) * hpScale)),
      atk: Math.round(Number(raw.atk) || 0),
    });
  }
  const mut = mutators().find((m) => String(m.id) === String(mutatorId || ""));
  if (kind === "boss" && mut && Array.isArray(mut.summons)) {
    for (const s of mut.summons) {
      summons.push({
        ...s,
        id: `${String(s.id)}_c${cycle}`,
        atk: (Number(s.atk) || 0) + cycle,
        hp: Math.round((Number(s.hp) || 1) * hpScale),
      });
    }
  } else if (kind === "elite") {
    summons.push(
      { id: `endless_elite_a_${cycle}`, name: "Заводной стажёр", atk: 3 + cycle, hp: 12 + cycle * 4, tags: { taunt: 1 } },
      { id: `endless_elite_b_${cycle}`, name: "Подмастерье смены", atk: 4 + cycle, hp: 10 + cycle * 3 },
    );
  } else if (kind === "wave" && (rolls[0] ?? 0.5) < 0.4) {
    summons.push({ id: `endless_add_${cycle}`, name: "Подмастерье смены", atk: 2 + cycle, hp: 8 + cycle * 3 });
  }

  return {
    kind,
    node_index: nodeIndex,
    cycle,
    wave,
    encounter_id: String(boss.id),
    boss,
    start_summons: summons,
    mutator_id: kind === "boss" ? mutatorId : null,
    tokens_award: int((cfg().tokens || {})[kind], 0),
  } as EndlessNode;
}

function buildNode(
  cycle: number,
  nodeIndex: number,
  kind: EndlessNode["kind"],
  mutatorId: string | null,
  rolls: number[],
): EndlessNode {
  if (kind === "wave" || kind === "elite" || kind === "boss") {
    return buildCombatNode(cycle, nodeIndex, kind, mutatorId, rolls);
  }
  const wave = (cycle - 1) * ENDLESS_NODES_PER_CYCLE + nodeIndex + 1;
  return {
    kind,
    node_index: nodeIndex,
    cycle,
    wave,
    encounter_id: `${kind}_${wave}`,
    mutator_id: mutatorId,
    tokens_award: int((cfg().tokens || {})[kind], 0),
  };
}

export async function getEndlessRoute(env: Env, userId: number, runId: string): Promise<EndlessRouteRow | null> {
  return first<EndlessRouteRow>(
    env,
    `SELECT user_id, run_id, hero, status, cycle, node_index, node_status, current_kind,
            current_node_json, offers_json, mutator_id, tokens, hero_hp, hero_max_hp, buffs_json,
            combat_state_json,
            deck_json, deck_levels_json, items_json, last_event_json,
            rng_seed, rng_counter, state_version, active_battle_id, best_node, completed_nodes,
            battle_wins, total_damage
       FROM game_endless_runs WHERE user_id = ? AND run_id = ?`,
    userId,
    clean(runId, 64),
  );
}

export async function startEndlessRoute(
  env: Env,
  args: { userId: number; runId: string; hero: string; heroHp: number; heroMaxHp: number },
): Promise<PublicEndlessRoute> {
  const existing = await getEndlessRoute(env, args.userId, args.runId);
  if (existing) return publicRoute(await hydrateRunSnapshot(env, existing));
  const seed = randomSeedHex();
  const mutatorId = nextMutator(1);
  const rolls = await routeRolls(seed, args.runId, 0);
  const offers = pickOffers(rolls);
  const snapshot = await canonicalDeckForRun(env, args.userId, clean(args.hero, 32) || "tanya");
  await run(
    env,
    `INSERT INTO game_endless_runs
       (user_id, run_id, hero, status, cycle, node_index, node_status, offers_json, mutator_id,
        tokens, hero_hp, hero_max_hp, buffs_json, deck_json, deck_levels_json, items_json,
        last_event_json, rng_seed, rng_counter, state_version)
     VALUES (?, ?, ?, 'active', 1, 0, 'offers', ?, ?, 0, ?, ?, '{}', ?, ?, '[]', '{}', ?, 1, 1)
     ON CONFLICT(user_id, run_id) DO NOTHING`,
    args.userId,
    clean(args.runId, 64),
    clean(args.hero, 32) || "tanya",
    JSON.stringify(offers.map((id) => ({ id }))),
    mutatorId,
    Math.max(1, int(args.heroHp, 1)),
    Math.max(1, int(args.heroMaxHp, 1)),
    JSON.stringify(snapshot.deck),
    JSON.stringify(snapshot.levels),
    seed,
  );
  const row = await getEndlessRoute(env, args.userId, args.runId);
  if (!row) throw new Error("endless_start_failed");
  return publicRoute(row);
}

export async function chooseEndlessNode(
  env: Env,
  args: { userId: number; runId: string; choice: string },
): Promise<{ ok: true; route: PublicEndlessRoute } | { ok: false; error: string }> {
  const row = await getEndlessRoute(env, args.userId, args.runId);
  if (!row) return { ok: false, error: "endless_not_started" };
  if (row.status !== "active") return { ok: false, error: "endless_finished" };
  if (row.node_status === "active" && row.current_node_json) {
    return { ok: true, route: publicRoute(row) };
  }
  if (row.node_status !== "offers") return { ok: false, error: "endless_not_offers" };
  const offers = jparse<Array<{ id: string }>>(row.offers_json, []).map((o) => String(o.id));
  const nodeIndex = int(row.node_index);
  const isBoss = nodeIndex >= ENDLESS_NODES_PER_CYCLE - 1;
  const choice = isBoss ? "boss" : clean(args.choice, 24);
  if (!isBoss && !offers.includes(choice)) return { ok: false, error: "endless_choice_not_offered" };
  if (!isBoss && !["wave", "elite", "camp", "trader", "event"].includes(choice)) {
    return { ok: false, error: "endless_bad_choice" };
  }
  const rolls = await routeRolls(row.rng_seed, row.run_id, int(row.rng_counter) || 0);
  const node = buildNode(int(row.cycle, 1), nodeIndex, choice as EndlessNode["kind"], row.mutator_id, rolls);
  const updated = await run(
    env,
    `UPDATE game_endless_runs
        SET node_status = 'active', current_kind = ?, current_node_json = ?,
            offers_json = '[]', rng_counter = rng_counter + 1,
            state_version = state_version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND run_id = ? AND node_status = 'offers' AND state_version = ?`,
    node.kind,
    JSON.stringify(node),
    args.userId,
    row.run_id,
    int(row.state_version),
  );
  if (updated <= 0) {
    const latest = await getEndlessRoute(env, args.userId, args.runId);
    return latest && latest.node_status === "active"
      ? { ok: true, route: publicRoute(latest) }
      : { ok: false, error: "endless_state_conflict" };
  }
  await run(
    env,
    `INSERT INTO game_endless_nodes
       (user_id, run_id, node_index, cycle, kind, encounter_id, status, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
     ON CONFLICT(user_id, run_id, node_index) DO UPDATE SET
       kind = excluded.kind, encounter_id = excluded.encounter_id,
       payload_json = excluded.payload_json`,
    args.userId,
    row.run_id,
    nodeIndex,
    int(row.cycle, 1),
    node.kind,
    node.encounter_id,
    JSON.stringify(node),
  );
  const latest = await getEndlessRoute(env, args.userId, args.runId);
  if (!latest) return { ok: false, error: "endless_state_missing" };
  return { ok: true, route: publicRoute(latest) };
}

/**
 * Advances to the next node after a verified battle or a noncombat action.
 * The node row and the route row are updated together; the unique node key
 * makes a retry harmless.
 */
async function advanceRoute(
  env: Env,
  row: EndlessRouteRow,
  nodeIndex: number,
  cycle: number,
  patch: {
    hp?: number;
    maxHp?: number;
    tokens?: number;
    buffs?: Record<string, number>;
    combatState?: RunCombatState;
    battleWin?: boolean;
    damage?: number;
    deck?: string[];
    items?: string[];
    lastEvent?: AnyObj;
    event?: { id: string; type: string };
  },
): Promise<{ route: PublicEndlessRoute; applied: boolean }> {
  const nextIndex = nodeIndex + 1;
  const nextCycle = nextIndex >= ENDLESS_NODES_PER_CYCLE ? cycle + 1 : cycle;
  const wrapped = nextIndex >= ENDLESS_NODES_PER_CYCLE;
  const index = wrapped ? 0 : nextIndex;
  const mutatorId = wrapped ? nextMutator(nextCycle) : row.mutator_id;
  const rolls = await routeRolls(row.rng_seed, row.run_id, int(row.rng_counter) || 0);
  const bossNode = index === ENDLESS_NODES_PER_CYCLE - 1
    ? buildNode(nextCycle, index, "boss", mutatorId, rolls)
    : null;
  const offers = bossNode ? [] : pickOffers(rolls);
  const completedNodes = Math.max(int(row.completed_nodes), nodeIndex + 1 + (cycle - 1) * ENDLESS_NODES_PER_CYCLE);
  const bestNode = Math.max(int(row.best_node), (cycle - 1) * ENDLESS_NODES_PER_CYCLE + nodeIndex + 1);
  const nextRow: EndlessRouteRow = {
    ...row,
    cycle: nextCycle,
    node_index: index,
    node_status: bossNode ? "active" : "offers",
    current_kind: bossNode ? "boss" : null,
    current_node_json: bossNode ? JSON.stringify(bossNode) : null,
    offers_json: JSON.stringify(offers.map((id) => ({ id }))),
    mutator_id: mutatorId,
    tokens: patch.tokens ?? row.tokens,
    hero_hp: patch.hp ?? row.hero_hp,
    hero_max_hp: patch.maxHp ?? row.hero_max_hp,
    buffs_json: JSON.stringify(patch.buffs ?? jparse(row.buffs_json, {})),
    combat_state_json: JSON.stringify(patch.combatState ?? parseRunCombatState(row.combat_state_json)),
    deck_json: JSON.stringify(patch.deck ?? jparse<string[]>(row.deck_json, [])),
    items_json: JSON.stringify(patch.items ?? jparse<string[]>(row.items_json, [])),
    last_event_json: JSON.stringify(patch.lastEvent ?? jparse<AnyObj>(row.last_event_json, {})),
    best_node: bestNode,
    completed_nodes: completedNodes,
    battle_wins: int(row.battle_wins) + (patch.battleWin ? 1 : 0),
    total_damage: int(row.total_damage) + Math.max(0, int(patch.damage)),
    state_version: int(row.state_version) + 1,
    active_battle_id: null,
  };
  const statements = [
    stmt(
      env,
      `UPDATE game_endless_runs
          SET cycle = ?, node_index = ?, node_status = ?, current_kind = ?,
              current_node_json = ?, offers_json = ?, mutator_id = ?, tokens = ?,
              active_battle_id = NULL,
              active_battle_claimed_at = NULL,
              hero_hp = ?, hero_max_hp = ?, buffs_json = ?, best_node = ?, completed_nodes = ?,
              battle_wins = COALESCE(battle_wins, 0) + ?, total_damage = COALESCE(total_damage, 0) + ?,
              combat_state_json = ?,
              deck_json = ?, items_json = ?, last_event_json = ?,
              rng_counter = rng_counter + 1, state_version = state_version + 1,
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND run_id = ? AND node_index = ? AND state_version = ?`,
      nextCycle,
      index,
      bossNode ? "active" : "offers",
      bossNode ? "boss" : null,
      bossNode ? JSON.stringify(bossNode) : null,
      JSON.stringify(offers.map((id) => ({ id }))),
      mutatorId,
      patch.tokens ?? row.tokens,
      patch.hp ?? row.hero_hp,
      patch.maxHp ?? row.hero_max_hp,
      JSON.stringify(patch.buffs ?? jparse(row.buffs_json, {})),
      bestNode,
      completedNodes,
      patch.battleWin ? 1 : 0,
      Math.max(0, int(patch.damage)),
      JSON.stringify(patch.combatState ?? parseRunCombatState(row.combat_state_json)),
      nextRow.deck_json,
      nextRow.items_json,
      nextRow.last_event_json,
      row.user_id,
      row.run_id,
      nodeIndex,
      int(row.state_version),
    ),
    stmt(
      env,
      `UPDATE game_endless_nodes SET status = 'completed', completed_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND run_id = ? AND node_index = ? AND status = 'active'`,
      row.user_id,
      row.run_id,
      nodeIndex,
    ),
  ];
  if (bossNode) {
    statements.push(stmt(
      env,
      `INSERT INTO game_endless_nodes
         (user_id, run_id, node_index, cycle, kind, encounter_id, status, payload_json)
       VALUES (?, ?, ?, ?, 'boss', ?, 'active', ?)
       ON CONFLICT(user_id, run_id, node_index) DO UPDATE SET
         kind = excluded.kind, encounter_id = excluded.encounter_id,
         status = excluded.status, payload_json = excluded.payload_json`,
      row.user_id,
      row.run_id,
      index,
      nextCycle,
      bossNode.encounter_id,
      JSON.stringify(bossNode),
    ));
  }
  if (patch.event) {
    // The receipt is in the same D1 batch as the route/deck change. A crash
    // after the commit can therefore always replay the original response.
    statements.push(stmt(
      env,
      `INSERT OR IGNORE INTO game_endless_events
         (user_id, run_id, event_id, event_type, response_json)
       SELECT ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM game_endless_runs
           WHERE user_id = ? AND run_id = ? AND node_index = ? AND state_version = ?
        )`,
      row.user_id,
      row.run_id,
      patch.event.id,
      patch.event.type,
      JSON.stringify(publicRoute(nextRow)),
      row.user_id,
      row.run_id,
      index,
      int(row.state_version) + 1,
    ));
  }
  const results = await batch(env, statements);
  const applied = Number(results[0]?.meta?.changes || 0) > 0;
  const latest = await getEndlessRoute(env, row.user_id, row.run_id);
  if (!latest) throw new Error("endless_advance_failed");
  return { route: publicRoute(latest), applied };
}

export async function claimEndlessBattle(
  env: Env,
  args: {
    userId: number;
    runId: string;
    nodeIndex: number;
    battleId: string;
    staleSeconds?: number;
  },
): Promise<{ ok: true } | { ok: false; battleId: string | null }> {
  const staleSeconds = Math.max(10, Math.trunc(args.staleSeconds || 60));
  const cutoff = new Date(Date.now() - staleSeconds * 1000).toISOString().slice(0, 19).replace("T", " ");
  const claimed = await run(
    env,
    `UPDATE game_endless_runs
        SET active_battle_id = ?, active_battle_claimed_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND run_id = ? AND node_index = ? AND node_status = 'active'
        AND (
          (active_battle_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM game_battles b
             WHERE b.user_id = ? AND b.run_id = ? AND b.endless_node = ? AND b.status = 'active'
          ))
          OR active_battle_id = ?
          OR EXISTS (
            SELECT 1 FROM game_battles same
             WHERE same.user_id = ? AND same.battle_id = ? AND same.run_id = ? AND same.endless_node = ? AND same.status = 'active'
          )
          OR (
            active_battle_id IS NOT NULL
            AND active_battle_id <> ?
            AND (active_battle_claimed_at IS NULL OR active_battle_claimed_at < ?)
            AND NOT EXISTS (
              SELECT 1 FROM game_battles b2
               WHERE b2.user_id = ? AND b2.run_id = ? AND b2.endless_node = ? AND b2.status = 'active'
            )
          )
        )`,
    args.battleId,
    args.userId,
    args.runId,
    args.nodeIndex,
    args.userId,
    args.runId,
    args.nodeIndex,
    args.battleId,
    args.userId,
    args.battleId,
    args.runId,
    args.nodeIndex,
    args.battleId,
    cutoff,
    args.userId,
    args.runId,
    args.nodeIndex,
  );
  if (claimed > 0) return { ok: true };
  const active = await first<{ battle_id: string }>(
    env,
    `SELECT battle_id FROM game_battles
      WHERE user_id = ? AND run_id = ? AND endless_node = ? AND status = 'active'
      ORDER BY updated_at DESC LIMIT 1`,
    args.userId,
    args.runId,
    args.nodeIndex,
  );
  const row = await getEndlessRoute(env, args.userId, args.runId);
  return { ok: false, battleId: active?.battle_id || row?.active_battle_id || null };
}

export async function releaseEndlessBattleClaim(
  env: Env,
  args: { userId: number; runId: string; nodeIndex: number; battleId: string },
): Promise<void> {
  await run(
    env,
    `UPDATE game_endless_runs
        SET active_battle_id = NULL, active_battle_claimed_at = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND run_id = ? AND node_index = ? AND active_battle_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM game_battles b
           WHERE b.user_id = ? AND b.run_id = ? AND b.endless_node = ? AND b.status = 'active'
        )`,
    args.userId,
    args.runId,
    args.nodeIndex,
    args.battleId,
    args.userId,
    args.runId,
    args.nodeIndex,
  );
}

export async function bindEndlessBattle(
  env: Env,
  args: {
    userId: number;
    runId: string;
    nodeIndex: number;
    battleId: string;
    combatState?: RunCombatState;
  },
): Promise<void> {
  await batch(env, [
    stmt(
      env,
      `UPDATE game_endless_runs
          SET active_battle_id = ?, active_battle_claimed_at = CURRENT_TIMESTAMP,
              combat_state_json = COALESCE(?, combat_state_json),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND run_id = ? AND node_index = ? AND node_status = 'active'`,
      args.battleId,
      args.combatState ? JSON.stringify(args.combatState) : null,
      args.userId,
      args.runId,
      args.nodeIndex,
    ),
    stmt(
      env,
      `UPDATE game_endless_nodes SET battle_id = ?
        WHERE user_id = ? AND run_id = ? AND node_index = ? AND status = 'active'`,
      args.battleId,
      args.userId,
      args.runId,
      args.nodeIndex,
    ),
  ]);
}

export async function completeEndlessBattle(
  env: Env,
  args: {
    userId: number;
    runId: string;
    nodeIndex: number;
    cycle: number;
    damage: number;
    won: boolean;
    heroHp?: number;
    heroMaxHp?: number;
    combatState?: RunCombatState;
  },
): Promise<PublicEndlessRoute | null> {
  const row = await getEndlessRoute(env, args.userId, args.runId);
  if (!row || row.node_status !== "active") return row ? publicRoute(row) : null;
  if (int(row.node_index) !== args.nodeIndex || int(row.cycle, 1) !== args.cycle) {
    return publicRoute(row);
  }
  if (!args.won) {
    await run(
      env,
      `UPDATE game_endless_runs SET status = 'failed', node_status = 'failed',
              hero_hp = COALESCE(?, hero_hp), hero_max_hp = COALESCE(?, hero_max_hp),
              active_battle_id = NULL, updated_at = CURRENT_TIMESTAMP,
              active_battle_claimed_at = NULL,
              state_version = state_version + 1
        WHERE user_id = ? AND run_id = ?`,
      args.heroHp ?? null,
      args.heroMaxHp ?? null,
      args.userId,
      args.runId,
    );
    await run(
      env,
      `UPDATE game_endless_nodes SET status = 'failed', completed_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND run_id = ? AND node_index = ?`,
      args.userId,
      args.runId,
      args.nodeIndex,
    );
    const latest = await getEndlessRoute(env, args.userId, args.runId);
    return latest ? publicRoute(latest) : null;
  }
  const nextBuffs = jparse<Record<string, number>>(row.buffs_json, {});
  for (const key of ["atk", "summon"] as const) {
    if (Number(nextBuffs[key]) > 1) nextBuffs[key] = Number(nextBuffs[key]) - 1;
    else delete nextBuffs[key];
  }
  const advanced = await advanceRoute(env, row, args.nodeIndex, args.cycle, {
    battleWin: true,
    damage: args.damage,
    hp: args.heroHp,
    maxHp: args.heroMaxHp,
    buffs: nextBuffs,
    combatState: args.combatState
      ? { ...args.combatState, pending_rage: 0, pending_cd_reset: 0 }
      : { ...parseRunCombatState(row.combat_state_json), pending_rage: 0, pending_cd_reset: 0 },
  });
  return advanced.route;
}

function traderRolls(seed: string, runId: string, counter: number): Promise<number[]> {
  return battleRolls(seed, `endless-trader:${runId}`, Math.max(0, counter));
}

function chooseTraderRelic(itemId: string, items: string[], rolls: number[]): string | null {
  const config = baseGameConfig() as AnyObj;
  const rank: Record<string, number> = { common: 0, rare: 1, epic: 2, legendary: 3 };
  const floor = itemId === "epic_relic" ? 2 : 1;
  const all = (Array.isArray(config.items) ? config.items : []) as AnyObj[];
  const candidates = all.filter((it) => (rank[String(it.rarity || "common")] ?? 0) >= floor)
    // A relic the server simulator cannot reproduce must never be granted.
    .filter((it) => combatItemSupport(String(it.id)).supported);
  if (!candidates.length) return null;
  const owned = new Set(items);
  const available = candidates.filter((it) => !owned.has(String(it.id)));
  const pool = available.length ? available : candidates;
  const value = Number(rolls[0] ?? 0.5);
  return String(pool[Math.min(pool.length - 1, Math.max(0, Math.floor(value * pool.length)))].id);
}

function chooseWeakestCard(deck: string[], levels: Record<string, number>, heroId: string): string | null {
  const config = baseGameConfig() as AnyObj;
  const cards = (config.cards || {}) as Record<string, AnyObj>;
  const hero = ((config.heroes || {}) as Record<string, AnyObj>)[heroId] || {};
  const unique = new Set((Array.isArray(hero.unique_cards) ? hero.unique_cards : []).map((c: AnyObj) => String(c.id)));
  const candidates = deck.filter((id) => {
    const card = cards[id];
    return Boolean(card)
      && card.rarity !== "legendary"
      && card.rarity !== "unique"
      && !unique.has(id);
  });
  if (!candidates.length) return null;
  return candidates.reduce((weakest, id) => {
    const cost = Number(cards[id]?.cost ?? 99);
    const weakCost = Number(cards[weakest]?.cost ?? 99);
    if (cost !== weakCost) return cost < weakCost ? id : weakest;
    return (Number(levels[id]) || 1) < (Number(levels[weakest]) || 1) ? id : weakest;
  }, candidates[0]);
}

// Pure projection of the current stop. No future roll or client-selected card.
function campOptions(hp: number, maxHp: number, deck: string[], levels: Record<string, number>, hero: string) {
  const minDeck = 8;
  return {
    heal_hp: Math.min(maxHp, hp + Math.max(1, Math.round(maxHp * 0.35))),
    min_deck: minDeck,
    remove_id: deck.length > minDeck ? chooseWeakestCard(deck, levels, hero) : null,
    summon_fights: Math.max(1, int((cfg().buff || {}).fights, 3)),
  };
}

export async function buyEndlessTraderItem(
  env: Env,
  args: { userId: number; runId: string; itemId: string },
): Promise<{ ok: true; route: PublicEndlessRoute } | { ok: false; error: string }> {
  const row = await getEndlessRoute(env, args.userId, args.runId);
  if (!row || row.node_status !== "active" || row.current_kind !== "trader") {
    return { ok: false, error: "endless_not_trader" };
  }
  const node = jparse<EndlessNode | null>(row.current_node_json, null);
  if (!node || node.kind !== "trader") return { ok: false, error: "endless_node_missing" };
  const itemId = clean(args.itemId, 32);
  const item = (Array.isArray(cfg().trader) ? cfg().trader : []).find((t: AnyObj) => String(t.id) === itemId);
  if (!item) return { ok: false, error: "endless_trader_item" };
  const bought = Array.isArray(node.bought) ? node.bought.slice() : [];
  if (bought.includes(itemId)) return { ok: true, route: publicRoute(row) };
  const price = Math.max(0, int(item.price));
  if (int(row.tokens) < price) return { ok: false, error: "endless_insufficient_tokens" };

  const items = jparse<string[]>(row.items_json, []).filter((id) => typeof id === "string");
  let hp = int(row.hero_hp);
  let maxHp = int(row.hero_max_hp, 1);
  let tokens = int(row.tokens);
  let rngCounter = int(row.rng_counter);
  let relic: string | null = null;
  const buffs = jparse<Record<string, number>>(row.buffs_json, {});
  const combatState = parseRunCombatState(row.combat_state_json);
  if (itemId === "potion_full") hp = maxHp;
  if (itemId === "max_hp_up") { maxHp += 12; hp += 12; }
  if (itemId === "buff_copy") buffs.atk = Math.max(1, int((cfg().buff || {}).fights, 3));
  if (itemId === "buff_summon") buffs.summon = Math.max(1, int((cfg().buff || {}).fights, 3));
  if (itemId === "cd_reset") combatState.pending_cd_reset = 1;
  if (itemId === "rage_boost") combatState.pending_rage = Math.min(100, int(combatState.pending_rage) + 50);
  if (itemId === "relic" || itemId === "epic_relic") {
    if (items.length >= 14) return { ok: false, error: "endless_items_full" };
    // The client never supplies the relic. The hidden per-run seed and counter
    // make the roll deterministic for the server and replayable on retry.
    const rolls = await traderRolls(row.rng_seed, row.run_id, rngCounter);
    relic = chooseTraderRelic(itemId, items, rolls);
    if (!relic) return { ok: false, error: "endless_trader_relic_empty" };
    items.push(relic);
    rngCounter += 1;
  }
  tokens -= price;
  const purchase = {
    type: "trader",
    item_id: itemId,
    price,
    relic,
    node_index: int(row.node_index),
    cycle: int(row.cycle, 1),
    ...(itemId === "cd_reset" ? { effect: "cd_reset" } : {}),
    ...(itemId === "rage_boost" ? { effect: "rage_boost", pending_rage: combatState.pending_rage } : {}),
  };
  node.bought = [...bought, itemId];
  node.last_purchase = purchase;

  const results = await batch(env, [
    stmt(
      env,
      `UPDATE game_endless_runs
          SET tokens = ?, hero_hp = ?, hero_max_hp = ?, buffs_json = ?,
              items_json = ?, current_node_json = ?, last_event_json = ?,
              combat_state_json = ?,
              rng_counter = ?, state_version = state_version + 1, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND run_id = ? AND node_index = ? AND node_status = 'active'
          AND current_kind = 'trader' AND state_version = ? AND tokens >= ?`,
      tokens,
      hp,
      maxHp,
      JSON.stringify(buffs),
      JSON.stringify(items),
      JSON.stringify(node),
      JSON.stringify(purchase),
      JSON.stringify(combatState),
      rngCounter,
      args.userId,
      row.run_id,
      int(row.node_index),
      int(row.state_version),
      price,
    ),
    stmt(
      env,
      `UPDATE game_endless_nodes SET payload_json = ?
        WHERE user_id = ? AND run_id = ? AND node_index = ? AND status = 'active'`,
      JSON.stringify(node),
      args.userId,
      row.run_id,
      int(row.node_index),
    ),
  ]);
  const latest = await getEndlessRoute(env, args.userId, row.run_id);
  if (!latest) return { ok: false, error: "endless_state_missing" };
  if (Number(results[0]?.meta?.changes || 0) <= 0) {
    const latestNode = jparse<EndlessNode | null>(latest.current_node_json, null);
    if (latestNode && Array.isArray(latestNode.bought) && latestNode.bought.includes(itemId)) {
      return { ok: true, route: publicRoute(latest) };
    }
    return { ok: false, error: "endless_state_conflict" };
  }
  return { ok: true, route: publicRoute(latest) };
}

export async function completeEndlessNoncombat(
  env: Env,
  args: {
    userId: number;
    runId: string;
    transitionId: string;
    choice: string;
    target?: string;
    expectedVersion?: number;
  },
): Promise<{ ok: true; route: PublicEndlessRoute } | { ok: false; error: string }> {
  let row = await getEndlessRoute(env, args.userId, args.runId);
  if (!row) return { ok: false, error: "endless_not_started" };
  const nodeIndex = int(row.node_index);
  // The transition key must remain stable after the route advances so a
  // timed-out retry returns its original response. A stale key can only
  // return that old response; it never advances the current node.
  const eventId = clean(args.transitionId, 96) || `complete:${row.run_id}:${nodeIndex}`;
  // Check the durable idempotency receipt before validating the *current*
  // node. After a successful transition the route is already on the next node,
  // so a timed-out retry must still get the original response.
  const replay = await first<{ response_json: string }>(
    env,
    "SELECT response_json FROM game_endless_events WHERE user_id = ? AND run_id = ? AND event_id = ?",
    args.userId,
    row.run_id,
    eventId,
  );
  if (replay) return { ok: true, route: JSON.parse(replay.response_json) as PublicEndlessRoute };
  if (args.expectedVersion !== undefined && int(args.expectedVersion) !== int(row.state_version)) {
    return { ok: false, error: "endless_state_conflict" };
  }
  if (row.status !== "active") return { ok: false, error: "endless_finished" };
  if (row.node_status !== "active" || !row.current_node_json) return { ok: false, error: "endless_no_active_node" };
  const node = jparse<EndlessNode | null>(row.current_node_json, null);
  if (!node) return { ok: false, error: "endless_node_missing" };
  if (["wave", "elite", "boss"].includes(node.kind)) return { ok: false, error: "endless_battle_node" };

  const choice = clean(args.choice, 32);
  let hp = int(row.hero_hp);
  let maxHp = int(row.hero_max_hp, 1);
  let tokens = int(row.tokens);
  let deck = jparse<string[]>(row.deck_json, []).filter((id) => typeof id === "string");
  const buffs = jparse<Record<string, number>>(row.buffs_json, {});
  let lastEvent: AnyObj | null = null;
  if (!deck.length) {
    row = await hydrateRunSnapshot(env, row);
    deck = jparse<string[]>(row.deck_json, []);
  }
  if (node.kind === "camp") {
    if (!["heal", "remove", "summon"].includes(choice)) return { ok: false, error: "endless_camp_choice" };
    const camp = campOptions(hp, maxHp, deck, jparse<Record<string, number>>(row.deck_levels_json, {}), row.hero);
    if (choice === "heal") {
      hp = camp.heal_hp;
      lastEvent = { type: "camp_heal", node_index: nodeIndex, cycle: int(row.cycle, 1), hp };
    }
    if (choice === "summon") {
      buffs.summon = camp.summon_fights;
      lastEvent = { type: "camp_summon", node_index: nodeIndex, cycle: int(row.cycle, 1) };
    }
    if (choice === "remove") {
      if (deck.length <= camp.min_deck) return { ok: false, error: "endless_deck_min_size" };
      const removed = camp.remove_id;
      if (!removed) return { ok: false, error: "endless_deck_no_candidates" };
      // New clients echo the card they saw. A mismatch can only cancel the action.
      if (args.target !== undefined && args.target !== removed) return { ok: false, error: "endless_deck_conflict" };
      const idx = deck.indexOf(removed);
      if (idx < 0) return { ok: false, error: "endless_deck_conflict" };
      deck = deck.slice(0, idx).concat(deck.slice(idx + 1));
      lastEvent = { type: "camp_remove", card_id: removed, node_index: nodeIndex, cycle: int(row.cycle, 1) };
    }
  } else if (node.kind === "trader") {
    if (choice !== "leave") return { ok: false, error: "endless_use_trader" };
    lastEvent = { type: "trader_leave", node_index: nodeIndex, cycle: int(row.cycle, 1) };
  } else if (node.kind === "event") {
    if (!choice) return { ok: false, error: "endless_event_choice" };
    tokens += Math.max(0, int((cfg().tokens || {}).event, 1));
    lastEvent = { type: "event", choice, node_index: nodeIndex, cycle: int(row.cycle, 1) };
  } else {
    return { ok: false, error: "endless_bad_node" };
  }

  const advanced = await advanceRoute(env, row, nodeIndex, int(row.cycle, 1), {
    hp,
    maxHp,
    tokens,
    buffs,
    deck,
    lastEvent: lastEvent || undefined,
    event: { id: eventId, type: node.kind },
  });
  if (!advanced.applied) return { ok: false, error: "endless_state_conflict" };
  return { ok: true, route: advanced.route };
}

export function endlessWaveFor(cycle: number, nodeIndex: number): number {
  return Math.max(1, (Math.max(1, cycle) - 1) * ENDLESS_NODES_PER_CYCLE + Math.max(0, nodeIndex) + 1);
}

export function isEndlessCombatKind(kind: string | null | undefined): boolean {
  return kind === "wave" || kind === "elite" || kind === "boss";
}
