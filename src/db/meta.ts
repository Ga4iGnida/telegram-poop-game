import type { Env } from "../env";
import type { AnyObj, PlayerMeta } from "../types";
import { baseGameConfig } from "../game/config";
import { actForStage, finalCampaignStage, lastStageOfAct } from "../game/campaign";
import { all, batch, first, jparse, run, stmt } from "./client";
import { seedStarterCards } from "./shop";
import { claimRunReward } from "./scores";
import { recordCampaignProgress } from "./campaign";
import { addSeasonPassXp, isVipActive } from "./monetization";

// Meta constants live in config.json (meta_config) except the few pure Python
// constants (story reward table, ally XP curve, mode coefficients, hardmode AP rules).
const META: AnyObj = baseGameConfig().meta_config;
const HARDMODE: AnyObj = (baseGameConfig() as AnyObj).hardmode || {};

const MAX_PROFILE_LEVEL = Number(META.max_level ?? 60);
const HERO_UNLOCK_COST = Number(META.hero_unlock_cost ?? 1200);
const HERO_ROSTER: AnyObj[] = (META.hero_roster as AnyObj[]) || [];
const HERO_IDS = new Set(HERO_ROSTER.map((h) => String(h.id)));
const SKILL_TREE: Record<string, AnyObj> = (META.skill_tree as Record<string, AnyObj>) || {};
const ASCENDANCIES: Record<string, AnyObj> = (META.ascendancies as Record<string, AnyObj>) || {};
const COSMETICS: Record<string, AnyObj[]> = (META.cosmetics as Record<string, AnyObj[]>) || {};
const CARDS: Record<string, AnyObj> = (baseGameConfig().cards as Record<string, AnyObj>) || {};

const AP_CAP = Number(HARDMODE?.ap?.cap ?? 12);
const AP_PER_TIER = Number(HARDMODE?.ap?.per_tier ?? 2);
const AP_PAID_TIERS = Number(HARDMODE?.ap?.paid_tiers ?? 6);
const MAX_HARDMODE_TIER = Number(HARDMODE?.max_tier ?? 10);

// game_data/skills_tree.py
const MODE_COEFFICIENTS: Record<string, number> = {
  story: 1.0,
  endless: 0.75,
  event_active: 3.0,
  event_archive: 1.5,
};

// game_data/story.py:745 — not exported into config.json.
const STORY_TUGRIKI_BY_STAGE: Record<number, number> = {
  1: 45, 2: 52, 3: 60, 4: 72, 5: 85, 6: 98, 7: 115, 8: 135, 9: 155, 10: 180, 11: 205, 12: 235,
};

// Anti-farm: an already-seen stage pays a small repeat reward, capped per UTC+7 day.
const STORY_REPEAT_PCT = 0.15;
const STORY_REPEAT_DAY_CAP = 120;
// Endless pays only for won battles, capped per UTC+7 day.
const ENDLESS_REWARD_DAY_CAP = 800;

function utc7DayKey(now = Date.now()): string {
  return new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
}

function intMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Record<string, number>;
}

// Closed cases are chapters, not raw stage keys: resolve each story boss stage to its
// stable chapter id so alias keys and stages without content ids cannot inflate the count.
function chapterStages(): Array<[string, number]> | null {
  const contentIds = (baseGameConfig() as AnyObj).content_ids as AnyObj | undefined;
  const chapters = contentIds?.chapters as AnyObj | undefined;
  const bosses = contentIds?.bosses as AnyObj | undefined;
  if (!chapters || typeof chapters !== "object" || !bosses || typeof bosses !== "object") return null;
  const out: Array<[string, number]> = [];
  for (const [chapterId, chapter] of Object.entries(chapters)) {
    const bossId = String((chapter as AnyObj)?.boss || "");
    const stage = Number((bosses[bossId] as AnyObj | undefined)?.stage);
    if (Number.isInteger(stage) && stage > 0) out.push([chapterId, stage]);
  }
  return out.length ? out : null;
}

function countClosedCases(stats: AnyObj): number {
  const clears = intMap(stats.story_stage_clears);
  const chapters = chapterStages();
  if (!chapters) {
    // Legacy stats without content ids: count the original 12 stage keys.
    return Object.keys(clears).filter((key) => {
      const stageNum = Number(key);
      return stageNum >= 1 && stageNum <= 12;
    }).length;
  }
  const clearedStages = new Set(
    Object.entries(clears)
      .filter(([, value]) => Number(value))
      .map(([key]) => Number(key)),
  );
  return chapters.filter(([, stage]) => clearedStages.has(stage)).length;
}

// game_data/heroes.py — not exported into config.json.
const MAX_ALLY_LEVEL = 10;
const ALLY_XP_REQ = [30, 50, 80, 120, 170, 230, 300, 390, 500];

const DEFAULT_COSMETICS: Record<string, string> = {
  frames: "frame_default",
  titles: "title_default",
  card_backs: "back_default",
  vfx: "vfx_default",
};
const DEFAULT_OWNED_COSMETICS = Object.values(DEFAULT_COSMETICS);

// db/achievements.py:12 — wave-2 achievements, not present in config.json.
const EXTRA_ACHIEVEMENTS: AnyObj[] = [
  { id: "ach_hardmode_1", cat: "story", name: "Слово «нет» знаешь?", desc: "Пройти сюжет на ступени сложности +1.", metric: "hardmode_best_tier", target: 1, reward_tugriki: 250, reward_tugriki_paid: 40, reward_cases: 1, reward_cosmetic: null },
  { id: "ach_hardmode_5", cat: "story", name: "Сюжет на нервах", desc: "Дойти до ступени сложности +5 в сюжете.", metric: "hardmode_best_tier", target: 5, reward_tugriki: 500, reward_tugriki_paid: 100, reward_cases: 2, reward_cosmetic: "title_don" },
  { id: "ach_hardmode_10", cat: "story", name: "Предел подъезда", desc: "Пройти сюжет на максимальной ступени +5.", metric: "hardmode_best_tier", target: 5, reward_tugriki: 1000, reward_tugriki_paid: 150, reward_cases: 3, reward_cosmetic: "frame_toxic" },
  { id: "ach_ap_12", cat: "story", name: "Шкала собрана", desc: "Собрать все 12 AP на ступенях сложности сюжета.", metric: "hardmode_ap", target: 12, reward_tugriki: 800, reward_tugriki_paid: 120, reward_cases: 0, reward_cosmetic: "frame_neon_hookah" },
  { id: "ach_dmg_250k", cat: "combat", name: "Урон на весь двор", desc: "Нанести 250 000 чистого урона за всё время.", metric: "total_damage", target: 250000, reward_tugriki: 400, reward_tugriki_paid: 60, reward_cases: 1, reward_cosmetic: null },
  { id: "ach_synergy_100", cat: "combat", name: "Комбинатор с опта", desc: "Активировать 100 парных синергий карт.", metric: "synergies_triggered", target: 100, reward_tugriki: 300, reward_tugriki_paid: 45, reward_cases: 1, reward_cosmetic: null },
  { id: "ach_summons_150", cat: "combat", name: "Штат Дым'Ока", desc: "Призвать 150 суммонов в боях.", metric: "summons_spawned", target: 150, reward_tugriki: 300, reward_tugriki_paid: 45, reward_cases: 1, reward_cosmetic: null },
  { id: "ach_endless_30", cat: "story", name: "Смена 30/30", desc: "Дойти до 30 волны в Бесконечном режиме.", metric: "max_endless_wave", target: 30, reward_tugriki: 500, reward_tugriki_paid: 80, reward_cases: 2, reward_cosmetic: null },
  { id: "ach_cases_50", cat: "collection", name: "Кейсозависимость", desc: "Открыть 50 кейсов любого типа.", metric: "cases_opened", target: 50, reward_tugriki: 350, reward_tugriki_paid: 50, reward_cases: 1, reward_cosmetic: null },
  { id: "ach_all_leg", cat: "collection", name: "Оптовая закупка", desc: "Собрать 5 Легендарных карт в коллекции.", metric: "legendaries_owned", target: 5, reward_tugriki: 700, reward_tugriki_paid: 90, reward_cases: 0, reward_cosmetic: "back_foil" },
  { id: "ach_cards_max", cat: "collection", name: "Десятка — не приговор", desc: "Прокачать 10 карт до максимального 10 уровня.", metric: "cards_at_max", target: 10, reward_tugriki: 600, reward_tugriki_paid: 80, reward_cases: 1, reward_cosmetic: null },
  { id: "ach_tugrich_10k", cat: "collection", name: "Тугричный магнат", desc: "Заработать 10 000 Тугриков за всё время.", metric: "tugriki_earned", target: 10000, reward_tugriki: 700, reward_tugriki_paid: 80, reward_cases: 1, reward_cosmetic: null },
].map((a) => ({ ...a, icon: `/game/assets/ach/${a.id}.webp` }));

const ACHIEVEMENTS: AnyObj[] = [...((META.achievements as AnyObj[]) || []), ...EXTRA_ACHIEVEMENTS];
const ACH_BY_ID = new Map(ACHIEVEMENTS.map((a) => [String(a.id), a]));

const ALLIES: Record<string, AnyObj> = (baseGameConfig().allies as Record<string, AnyObj>) || {};
const ALLY_IDS = new Set(Object.keys(ALLIES));
const STARTER_CARD_COUNT = Object.values(CARDS).filter((c) => c.starter).length;

function int(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function jval<T>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === "object") return raw as T;
  return jparse<T>(raw, fallback);
}

function damageToXp(damage: number, mode: string): number {
  const dmg = Math.max(0, int(damage));
  if (dmg <= 0) return 0;
  const coef = MODE_COEFFICIENTS[mode] ?? 1.0;
  return Math.max(1, Math.round(coef * 7.5 * Math.pow(dmg, 0.72)));
}

function xpToNextLevel(level: number): number {
  if (level >= MAX_PROFILE_LEVEL) return 0;
  const lv = Math.max(1, int(level));
  const raw = 600.0 + 300.0 * lv + 90.0 * Math.pow(lv, 1.35);
  return Math.max(500, Math.round(raw / 50.0) * 50);
}

function skillResetCost(resetCount: number): number {
  const cnt = Math.max(0, int(resetCount));
  if (cnt === 0) return 0;
  return 100 * Math.pow(2, Math.min(cnt - 1, 30));
}

function allyXpToNext(level: number): number {
  if (level >= MAX_ALLY_LEVEL) return 0;
  const idx = clamp(int(level) - 1, 0, ALLY_XP_REQ.length - 1);
  return ALLY_XP_REQ[idx];
}

function clampTier(tier: unknown): number {
  const t = int(tier);
  return clamp(t, 0, MAX_HARDMODE_TIER);
}

/** AP is derived from the set of cleared tiers, not from clear order.
 *  Paid tiers are Normal (0) through +AP_PAID_TIERS-1. This repairs old
 *  profiles that jumped straight to +10 and missed earlier tier grants. */
function syncHardmodeAp(stats: AnyObj): number {
  const rawCleared = Array.isArray(stats.hardmode_cleared) ? stats.hardmode_cleared : [];
  const paidTiers = new Set<number>();
  for (const raw of rawCleared) {
    const t = int(raw, -1);
    if (t >= 0 && t < AP_PAID_TIERS && t <= MAX_HARDMODE_TIER) paidTiers.add(t);
  }
  const earned = Math.min(AP_CAP, paidTiers.size * AP_PER_TIER);
  const current = Math.max(0, int(stats.hardmode_ap));
  if (earned > current) stats.hardmode_ap = earned;
  return Math.max(0, int(stats.hardmode_ap) - current);
}

/** Hardmode completion still records the tier and best, then reconciles AP. */
function hardmodeApGain(stats: AnyObj, tier: unknown): number {
  const t = clampTier(tier);
  const best = int(stats.hardmode_best_tier ?? -1, -1);
  const rawCleared = Array.isArray(stats.hardmode_cleared) ? stats.hardmode_cleared : [];
  const cleared = new Set<number>(
    rawCleared.map((x: unknown) => String(x)).filter((s: string) => /^-?\d+$/.test(s)).map(Number),
  );
  cleared.add(t);
  stats.hardmode_cleared = [...cleared].sort((a, b) => a - b);
  if (t > best) stats.hardmode_best_tier = t;
  if (t === 5) stats.hardmode5_trophy = true;
  return syncHardmodeAp(stats);
}

export async function getOrCreateMetaProfile(env: Env, userId: number): Promise<PlayerMeta> {
  const uid = int(userId);
  const select = "SELECT xp, level, tugriki, tugriki_paid, unlocked_heroes, story_cleared_tanya, active_hero, active_allies, selected_cosmetics, owned_cosmetics, stats, ascendancy_points_bonus FROM player_meta WHERE user_id = ?";
  let row = await first<Record<string, unknown>>(env, select, uid);
  if (!row) {
    // FTUE: a brand-new profile starts with one free standard case so the shop is not dead on launch.
    await run(env, "INSERT OR IGNORE INTO player_meta (user_id, stats) VALUES (?, '{\"free_standard_cases\":1}')", uid);
    await seedStarterCards(env, uid);
    row = await first<Record<string, unknown>>(env, select, uid);
  }
  let storyCleared = Boolean(row?.story_cleared_tanya);
  if (!storyCleared) {
    const clearRow = await first<{ cleared: number }>(
      env,
      `SELECT (
        EXISTS(SELECT 1 FROM game_scores WHERE user_id = ? AND (wins_count > 0 OR max_stage >= 8))
        OR EXISTS(SELECT 1 FROM player_campaign_progress WHERE user_id = ? AND act_id = 'act_1' AND cleared = 1)
      ) AS cleared`,
      uid,
      uid,
    );
    if (Number(clearRow?.cleared) > 0) {
      storyCleared = true;
      await run(env, "UPDATE player_meta SET story_cleared_tanya = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?", uid);
    }
  }
  const lv = Math.max(1, int(row?.level ?? 1, 1));
  const xp = Math.max(0, int(row?.xp));
  return {
    user_id: uid,
    xp,
    xp_next: xpToNextLevel(lv),
    level: lv,
    tugriki: Math.max(0, int(row?.tugriki)),
    tugriki_paid: Math.max(0, Math.min(int(row?.tugriki), int(row?.tugriki_paid))),
    unlocked_heroes: jval<string[]>(row?.unlocked_heroes, ["tanya"]),
    story_cleared_tanya: storyCleared,
    active_hero: String(row?.active_hero || "tanya"),
    active_allies: jval<string[]>(row?.active_allies, ["liza", "rita"]),
    selected_cosmetics: { ...DEFAULT_COSMETICS, ...jval<Record<string, string>>(row?.selected_cosmetics, {}) },
    owned_cosmetics: jval<string[]>(row?.owned_cosmetics, [...DEFAULT_OWNED_COSMETICS]),
    stats: jval<AnyObj>(row?.stats, {}),
    ascendancy_points_bonus: Math.max(0, int(row?.ascendancy_points_bonus)),
  };
}

interface MetaFields {
  xp: number;
  level: number;
  tugriki?: number;
  tugrikiDelta?: number;
  unlockedHeroes?: string[];
  storyCleared: boolean;
  selectedCosmetics?: AnyObj;
  ownedCosmetics?: string[];
  stats?: AnyObj;
  /** Only the changed top-level stats keys; written with json_set so other keys survive. */
  statsPatch?: AnyObj;
  apBonus: number;
}

async function saveMetaFields(env: Env, uid: number, f: MetaFields): Promise<void> {
  const add = f.tugrikiDelta !== undefined;
  const tugSql = add ? "MAX(0, tugriki + ?)" : "?";
  const tugVal = add ? f.tugrikiDelta : (f.tugriki ?? 0);
  const sets = [
    "xp=?",
    "level=?",
    `tugriki=${tugSql}`,
    // Monotonic: a stale snapshot must never un-clear a concurrent Act I clear.
    "story_cleared_tanya=MAX(COALESCE(story_cleared_tanya, 0), ?)",
    "ascendancy_points_bonus=?",
    "updated_at=CURRENT_TIMESTAMP",
  ];
  const params: unknown[] = [f.xp, f.level, tugVal, f.storyCleared ? 1 : 0, f.apBonus];
  if (f.unlockedHeroes !== undefined) {
    sets.push("unlocked_heroes=?");
    params.push(JSON.stringify(f.unlockedHeroes));
  }
  if (f.selectedCosmetics !== undefined) {
    sets.push("selected_cosmetics=?");
    params.push(JSON.stringify(f.selectedCosmetics));
  }
  if (f.ownedCosmetics !== undefined) {
    sets.push("owned_cosmetics=?");
    params.push(JSON.stringify(f.ownedCosmetics));
  }
  const patchKeys = f.statsPatch ? Object.keys(f.statsPatch).filter((k) => /^[A-Za-z0-9_]+$/.test(k)) : [];
  if (patchKeys.length) {
    sets.push(`stats=json_set(COALESCE(stats, '{}'), ${patchKeys.map((k) => `'$.${k}', json(?)`).join(", ")})`);
    for (const k of patchKeys) params.push(JSON.stringify(f.statsPatch![k]));
  } else if (f.stats !== undefined) {
    sets.push("stats=?");
    params.push(JSON.stringify(f.stats));
  }
  params.push(uid);
  await run(env, `UPDATE player_meta SET ${sets.join(", ")} WHERE user_id=?`, ...params);
}

async function ensureMetaRow(env: Env, uid: number): Promise<void> {
  await run(env, "INSERT OR IGNORE INTO player_meta (user_id) VALUES (?)", uid);
}

export async function addTugriki(env: Env, userId: number, delta: number): Promise<number> {
  const uid = int(userId);
  await ensureMetaRow(env, uid);
  const row = await first<{ tugriki: number }>(
    env,
    "UPDATE player_meta SET tugriki = MAX(0, tugriki + ?), updated_at = CURRENT_TIMESTAMP WHERE user_id = ? RETURNING tugriki",
    int(delta),
    uid,
  );
  return Math.max(0, int(row?.tugriki));
}

// ---------------------------------------------------------------------------
// Talents / Ascendancy
// ---------------------------------------------------------------------------

interface AscEntry {
  id: string;
  nodes: string[];
}

type AscMap = Record<string, AscEntry>;

function normalizeAscMap(raw: unknown): AscMap {
  const data = jval<AnyObj>(raw, {});
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out: AscMap = {};
  for (const [hid, ent] of Object.entries(data)) {
    if (!ent || typeof ent !== "object" || Array.isArray(ent)) continue;
    const e = ent as AnyObj;
    const id = String(e.id || "");
    const nodes = Array.isArray(e.nodes) ? (e.nodes as unknown[]).map(String) : [];
    if (id || nodes.length) out[String(hid)] = { id, nodes };
  }
  return out;
}

function ascEntryCost(entry: AscEntry | undefined): number {
  const asc = ASCENDANCIES[String(entry?.id || "")];
  if (!asc) return 0;
  const costMap = new Map<string, number>(((asc.nodes as AnyObj[]) || []).map((n) => [String(n.id), int(n.cost)]));
  return (entry?.nodes || []).reduce((sum, nid) => sum + (costMap.get(nid) ?? 0), 0);
}

function computeTalentStats(unlockedNodes: string[], ascId: string, ascNodes: string[]): AnyObj {
  const totals: AnyObj = {};
  const bump = (stats: AnyObj | undefined) => {
    for (const [k, v] of Object.entries(stats || {})) {
      totals[k] = round4(Number(totals[k] ?? 0) + Number(v));
    }
  };
  for (const nid of unlockedNodes) bump(SKILL_TREE[nid]?.stats as AnyObj | undefined);
  const asc = ASCENDANCIES[ascId];
  if (asc) {
    const byId = new Map<string, AnyObj>(((asc.nodes as AnyObj[]) || []).map((n) => [String(n.id), n]));
    for (const nid of ascNodes) bump(byId.get(nid)?.stats as AnyObj | undefined);
  }
  return totals;
}

async function readTalentsRow(env: Env, uid: number): Promise<Record<string, unknown> | null> {
  return first<Record<string, unknown>>(
    env,
    "SELECT unlocked_nodes, ascendancy_id, ascendancy_nodes, reset_count, ascendancy_map FROM player_talents WHERE user_id = ?",
    uid,
  );
}

interface TalentState {
  unlocked: string[];
  ascId: string;
  ascNodes: string[];
  resets: number;
  ascMap: AscMap;
  migrated: boolean;
}

async function loadTalents(env: Env, uid: number, activeHero: string, create: boolean): Promise<TalentState> {
  let row = await readTalentsRow(env, uid);
  if (!row && create) {
    await run(env, "INSERT OR IGNORE INTO player_talents (user_id) VALUES (?)", uid);
    row = await readTalentsRow(env, uid);
  }
  const unlocked = row ? jval<string[]>(row.unlocked_nodes, ["origin"]) : ["origin"];
  if (!unlocked.includes("origin")) unlocked.unshift("origin");
  const ascId = String(row?.ascendancy_id || "");
  const ascNodes = row ? jval<string[]>(row.ascendancy_nodes, []).map(String) : [];
  const resets = Math.max(0, int(row?.reset_count));
  let ascMap = normalizeAscMap(row?.ascendancy_map);
  let migrated = false;
  // Legacy rows: one global ascension -> migrate under the active hero (once per row).
  if (!Object.keys(ascMap).length && ASCENDANCIES[ascId]) {
    ascMap = { [activeHero || "tanya"]: { id: ascId, nodes: ascNodes.map(String) } };
    migrated = true;
  }
  return { unlocked, ascId, ascNodes, resets, ascMap, migrated };
}

export async function getTalentsState(env: Env, userId: number): Promise<AnyObj> {
  const uid = int(userId);
  const prof = await getOrCreateMetaProfile(env, uid);
  const syncedAp = syncHardmodeAp(prof.stats);
  if (syncedAp > 0) {
    await run(
      env,
      "UPDATE player_meta SET stats=json_set(COALESCE(stats, '{}'), '$.hardmode_ap', ?), updated_at=CURRENT_TIMESTAMP WHERE user_id=?",
      Math.max(0, int(prof.stats.hardmode_ap)),
      uid,
    );
  }
  const activeHero = prof.active_hero || "tanya";
  const st = await loadTalents(env, uid, activeHero, true);
  if (st.migrated) {
    await run(
      env,
      "UPDATE player_talents SET ascendancy_map=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?",
      JSON.stringify(st.ascMap),
      uid,
    );
  }
  const activeEntry = st.ascMap[activeHero] || { id: "", nodes: [] };

  const spBonus = Math.max(0, int(prof.stats.skill_points_bonus));
  const spTotal = Math.max(0, prof.level - 1) + spBonus;
  const spSpent = Math.max(0, st.unlocked.filter((n) => n !== "origin").length);
  // Legacy milestones (Act I/II, level 35) + hardmode AP line; total cap 12, nobody's AP burns.
  const legacyAp = Math.min(8, prof.ascendancy_points_bonus + (prof.level >= 35 ? 2 : 0));
  const hardmodeAp = Math.max(0, int(prof.stats.hardmode_ap));
  const apTotal = Math.min(AP_CAP, legacyAp + hardmodeAp);
  const apSpent = ascEntryCost(st.ascMap[activeHero]);

  return {
    unlocked_nodes: st.unlocked,
    ascendancy_id: activeEntry.id,
    ascendancy_nodes: [...activeEntry.nodes],
    ascendancy_map: st.ascMap,
    reset_count: st.resets,
    reset_cost: skillResetCost(st.resets),
    skill_points_total: spTotal,
    skill_points_spent: spSpent,
    skill_points_avail: Math.max(0, spTotal - spSpent),
    ascendancy_points_total: apTotal,
    ascendancy_points_spent: apSpent,
    ascendancy_points_avail: Math.max(0, apTotal - apSpent),
    computed_stats: computeTalentStats(st.unlocked, activeEntry.id, activeEntry.nodes),
  };
}

export async function unlockTalentNode(env: Env, userId: number, nodeId: string): Promise<AnyObj> {
  const uid = int(userId);
  const node = SKILL_TREE[nodeId];
  if (!node) return { ok: false, error: "Узел не найден" };
  const st = await getTalentsState(env, uid);
  if ((st.unlocked_nodes as string[]).includes(nodeId)) return { ok: false, error: "Узел уже открыт" };
  if (int(st.skill_points_avail) <= 0) return { ok: false, error: "Нет свободных очков навыков" };
  const edges = ((node.edges as unknown[]) || []).map(String);
  if (!edges.some((adj) => (st.unlocked_nodes as string[]).includes(adj))) {
    return { ok: false, error: "Сначала откройте соседний узел" };
  }
  const newNodes = [...(st.unlocked_nodes as string[]), nodeId];
  const changes = await run(
    env,
    "UPDATE player_talents SET unlocked_nodes=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND unlocked_nodes=?",
    JSON.stringify(newNodes),
    uid,
    JSON.stringify(st.unlocked_nodes),
  );
  if (changes !== 1) return { ok: false, error: "Узел уже открыт" };
  return { ok: true, talents: await getTalentsState(env, uid) };
}

export async function unlockAscendancyNode(
  env: Env,
  userId: number,
  ascId: string,
  nodeId: string,
): Promise<AnyObj> {
  const uid = int(userId);
  const asc = ASCENDANCIES[ascId];
  if (!asc) return { ok: false, error: "Восхождение не найдено" };
  const heroId = String(asc.hero_id || asc.hero || "");
  const st = await getTalentsState(env, uid);
  const ascMap: AscMap = { ...(st.ascendancy_map as AscMap) };
  const entry = ascMap[heroId] || { id: "", nodes: [] };
  const curNodes = [...entry.nodes];
  if (entry.id && entry.id !== ascId && curNodes.length) {
    return { ok: false, error: "Сначала сбросьте Восхождение этого героя" };
  }
  const target = ((asc.nodes as AnyObj[]) || []).find((n) => String(n.id) === nodeId);
  if (!target) return { ok: false, error: "Узел Восхождения не найден" };
  if (curNodes.includes(nodeId)) return { ok: false, error: "Уже открыто" };
  const requires = ((target.requires as unknown[]) || []).map(String);
  if (requires.length && !requires.every((req) => curNodes.includes(req))) {
    return { ok: false, error: "Сначала откройте все соседние узлы Восхождения" };
  }
  const spentHero = ascEntryCost(ascMap[heroId]);
  if (int(st.ascendancy_points_total) - spentHero < int(target.cost)) {
    return { ok: false, error: "Недостаточно очков Восхождения" };
  }
  ascMap[heroId] = { id: ascId, nodes: [...curNodes, nodeId] };
  const prof = await getOrCreateMetaProfile(env, uid);
  const active = ascMap[prof.active_hero || "tanya"] || { id: "", nodes: [] };
  const changes = await run(
    env,
    "UPDATE player_talents SET ascendancy_map=?, ascendancy_id=?, ascendancy_nodes=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND ascendancy_map=?",
    JSON.stringify(ascMap),
    active.id,
    JSON.stringify(active.nodes),
    uid,
    JSON.stringify(st.ascendancy_map),
  );
  if (changes !== 1) return { ok: false, error: "Не удалось открыть узел Восхождения" };
  return { ok: true, talents: await getTalentsState(env, uid) };
}

export async function resetTalents(env: Env, userId: number): Promise<AnyObj> {
  const uid = int(userId);
  await ensureMetaRow(env, uid);
  const st = await getTalentsState(env, uid);
  const cost = int(st.reset_cost);
  if (cost > 0) {
    const changes = await run(
      env,
      "UPDATE player_meta SET tugriki=tugriki-?, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND (tugriki - COALESCE(tugriki_paid, 0)) >= ?",
      cost,
      uid,
      cost,
    );
    if (changes !== 1) return { ok: false, error: `Нужно ${cost} Тугриков для сброса` };
  }
  await run(
    env,
    `UPDATE player_talents SET unlocked_nodes='["origin"]', ascendancy_id='', ascendancy_nodes='[]',
     ascendancy_map='{}', reset_count=reset_count+1, updated_at=CURRENT_TIMESTAMP WHERE user_id=?`,
    uid,
  );
  const prof = await getOrCreateMetaProfile(env, uid);
  return { ok: true, tugriki: prof.tugriki, talents: await getTalentsState(env, uid) };
}

export async function resetHeroAscendancy(
  env: Env,
  userId: number,
  heroId?: string | null,
): Promise<AnyObj> {
  const uid = int(userId);
  const prof = await getOrCreateMetaProfile(env, uid);
  const targetHero = String(heroId || prof.active_hero || "tanya");
  const st = await getTalentsState(env, uid);
  const ascMap: AscMap = { ...(st.ascendancy_map as AscMap) };
  delete ascMap[targetHero];
  const active = ascMap[prof.active_hero || "tanya"] || { id: "", nodes: [] };
  const changes = await run(
    env,
    "UPDATE player_talents SET ascendancy_map=?, ascendancy_id=?, ascendancy_nodes=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND ascendancy_map=?",
    JSON.stringify(ascMap),
    active.id,
    JSON.stringify(active.nodes),
    uid,
    JSON.stringify(st.ascendancy_map),
  );
  if (changes !== 1) return { ok: false, error: "Не удалось сбросить Восхождение" };
  return { ok: true, talents: await getTalentsState(env, uid) };
}

// ---------------------------------------------------------------------------
// Heroes / cosmetics
// ---------------------------------------------------------------------------

export async function unlockHero(
  env: Env,
  userId: number,
  heroId: string,
  opts?: { free?: boolean },
): Promise<AnyObj> {
  const uid = int(userId);
  const hid = String(heroId);
  if (!HERO_IDS.has(hid)) return { ok: false, error: "Неизвестный герой" };
  const free = Boolean(opts?.free);
  const prof = await getOrCreateMetaProfile(env, uid);
  if (prof.unlocked_heroes.includes(hid)) return { ok: false, error: "Герой уже открыт" };
  if (!free) {
    return { ok: false, error: "Герои открываются за прохождение актов кампании" };
  }
  const needle = JSON.stringify(hid);
  const changes = free
    ? await run(
        env,
        "UPDATE player_meta SET unlocked_heroes = json_set(COALESCE(unlocked_heroes, '[\"tanya\"]'), '$[#]', ?), updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND instr(unlocked_heroes, ?)=0",
        hid,
        uid,
        needle,
      )
    : await run(
        env,
        "UPDATE player_meta SET tugriki=tugriki-?, unlocked_heroes = json_set(COALESCE(unlocked_heroes, '[\"tanya\"]'), '$[#]', ?), updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND (tugriki - COALESCE(tugriki_paid, 0)) >= ? AND instr(unlocked_heroes, ?)=0",
        HERO_UNLOCK_COST,
        hid,
        uid,
        HERO_UNLOCK_COST,
        needle,
      );
  if (changes !== 1) {
    const again = await getOrCreateMetaProfile(env, uid);
    if (again.unlocked_heroes.includes(hid)) return { ok: false, error: "Герой уже открыт" };
    if (!free && again.tugriki < HERO_UNLOCK_COST) return { ok: false, error: `Нужно ${HERO_UNLOCK_COST} Тугриков` };
    return { ok: false, error: "Не удалось открыть героя" };
  }
  const profile = await getOrCreateMetaProfile(env, uid);
  await syncAchievementMetrics(env, uid, {}, { heroes_unlocked: profile.unlocked_heroes.length });
  return { ok: true, profile };
}

export async function markActCleared(env: Env, userId: number, actId: number): Promise<void> {
  const uid = int(userId);
  const a = int(actId);
  if (a < 1 || a > 5) return;
  const prof = await getOrCreateMetaProfile(env, uid);
  const stats = { ...(prof.stats || {}), [`act${a}_cleared`]: true };
  if (a === 1) {
    await run(env, "UPDATE player_meta SET story_cleared_tanya = 1, stats = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?", JSON.stringify(stats), uid);
  } else {
    await run(env, "UPDATE player_meta SET stats = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?", JSON.stringify(stats), uid);
  }
}

export async function unlockHeroesForAct(env: Env, userId: number, actId: number): Promise<void> {
  const actMap: Record<number, string[]> = {
    1: ["liza"],
    2: ["rita"],
    3: ["jenya", "artem", "ruslan"],
  };
  const targets = actMap[int(actId)] || [];
  for (const hid of targets) {
    await unlockHero(env, userId, hid, { free: true });
  }
}

export async function handleCosmeticAction(
  env: Env,
  userId: number,
  slot: string,
  cosmeticId: string,
): Promise<AnyObj> {
  const uid = int(userId);
  const pool = COSMETICS[slot];
  if (!Array.isArray(pool) || !pool.length) return { ok: false, error: "Неизвестный слот косметики" };
  const cid = String(cosmeticId);
  const item = pool.find((x) => String(x.id) === cid);
  if (!item) return { ok: false, error: "Предмет не найден" };
  const prof = await getOrCreateMetaProfile(env, uid);
  const owned = [...prof.owned_cosmetics];
  const slotPath = "$." + JSON.stringify(slot);
  if (!owned.includes(cid)) {
    if (item.achievement_only) return { ok: false, error: "Открывается за достижение" };
    if (item.event_top) return { ok: false, error: `Эксклюзив Топ-${item.event_top} по итогам ивента` };
    const price = int(item.price);
    const isPremium = Boolean(item.premium || item.paid_only);
    if (isPremium) {
      if (int(prof.tugriki_paid) < price) return { ok: false, error: `Нужно ${price} премиум-Тугриков` };
      const changes = await run(
        env,
        `UPDATE player_meta SET tugriki=tugriki-?,
           tugriki_paid=tugriki_paid-?,
           owned_cosmetics=json_set(COALESCE(owned_cosmetics,'[]'), '$[#]', ?),
           selected_cosmetics=json_set(COALESCE(selected_cosmetics,'{}'), ?, ?),
           updated_at=CURRENT_TIMESTAMP
         WHERE user_id=? AND tugriki >= ? AND COALESCE(tugriki_paid, 0) >= ? AND instr(COALESCE(owned_cosmetics,'[]'), ?)=0`,
        price, price, cid, slotPath, cid, uid, price, price, JSON.stringify(cid),
      );
      if (changes !== 1) return { ok: false, error: "Не удалось купить предмет" };
    } else {
      const earnedBal = Math.max(0, Number(prof.tugriki || 0) - Number(prof.tugriki_paid || 0));
      if (earnedBal < price) return { ok: false, error: `Нужно ${price} заработанных 🪙 Тугриков` };
      // Append/select atomically: spend earned tugriki only, never drain real-money tugriki_paid.
      const changes = await run(
        env,
        `UPDATE player_meta SET tugriki=tugriki-?,
           owned_cosmetics=json_set(COALESCE(owned_cosmetics,'[]'), '$[#]', ?),
           selected_cosmetics=json_set(COALESCE(selected_cosmetics,'{}'), ?, ?),
           updated_at=CURRENT_TIMESTAMP
         WHERE user_id=? AND (tugriki - COALESCE(tugriki_paid, 0)) >= ? AND instr(COALESCE(owned_cosmetics,'[]'), ?)=0`,
        price, cid, slotPath, cid, uid, price, JSON.stringify(cid),
      );
      if (changes !== 1) return { ok: false, error: "Не удалось купить предмет" };
    }
  } else {
    await run(
      env,
      "UPDATE player_meta SET selected_cosmetics=json_set(COALESCE(selected_cosmetics,'{}'), ?, ?), updated_at=CURRENT_TIMESTAMP WHERE user_id=?",
      slotPath,
      cid,
      uid,
    );
  }
  return { ok: true, profile: await getOrCreateMetaProfile(env, uid) };
}

// ---------------------------------------------------------------------------
// Run rewards
// ---------------------------------------------------------------------------

export async function awardRunRewards(env: Env, args: AnyObj): Promise<AnyObj> {
  const uid = int(args.user_id ?? args.uid);
  if (!uid) throw new Error("awardRunRewards: user_id is required");
  const mode = String(args.mode || "story");
  let damage = clamp(int(args.damage), 0, 100000);
  if (int(args.turns) > 300) damage = 0; // anti-farm: turn cap zeroes damage-based rewards
  const won = Boolean(args.won);
  const stage = int(args.stage);
  const finalStage = finalCampaignStage() || 12;
  const act1LastStage = lastStageOfAct(1) || 8;
  const endlessWave = int(args.endless_wave);
  const battleWon = Boolean(args.battle_won);
  const enemyKind = String(args.enemy_kind || "");
  const synergiesTriggered = int(args.synergies_triggered);
  const summonsSpawned = int(args.summons_spawned);
  // Daily quests may still use legacy capped body values, but achievement progress
  // only grows from counters verified against the battle log.
  const combatMetricsFromLog = Boolean(args.combat_metrics_from_log);
  const starterLv1 = Boolean(args.starter_lv1 || args.is_starter_lv1);
  const winMetric = String(args.win_metric || "");
  const runId = String(args.run_id || "").slice(0, 64);
  const eventId = String(args.event_id || "");
  const runTotal = int(args.run_total);
  const difficulty = int(args.difficulty);
  // A fork choice is client-side only; do not trust its self-reported reward.
  const forkTugPct = 0;
  const bonusTugriki = Math.max(0, int(args.bonus_tugriki));

  const prof = await getOrCreateMetaProfile(env, uid);
  const talents = await getTalentsState(env, uid);
  const tStats = talents.computed_stats as AnyObj;

  const baseXp = damageToXp(damage, mode);
  const gainedXp = Math.round(baseXp * (1.0 + Number(tStats.xp_pct ?? 0)));

  const coef = MODE_COEFFICIENTS[mode] ?? 1.0;
  // Deep clone: the DB write below only patches top-level keys that actually changed,
  // so a stale snapshot can never roll back another request's stats.
  const baseStats: AnyObj = prof.stats ?? {};
  const stats: AnyObj = JSON.parse(JSON.stringify(baseStats));
  let rawTug = 15;
  let storyRepeat = false;
  let repeatCapLeft = 0;
  let caseFilesClosed = 0;
  if (mode === "story") {
    const battle = won || battleWon;
    const fullWin = won && stage >= finalStage;
    const stageKey = String(Math.max(1, stage));
    const seen = intMap(stats.story_stage_seen);
    const clears = intMap(stats.story_stage_clears);
    const firstSeen = !int(seen[stageKey]);
    const firstBossClear = battleWon && enemyKind === "boss" && !int(clears[stageKey]);
    if (firstBossClear && damage > 0) caseFilesClosed = 1;
    const baseStageTug = battle ? (STORY_TUGRIKI_BY_STAGE[Math.max(1, stage)] ?? 80) : 0;
    const kindMult = fullWin || firstBossClear ? 1 : enemyKind === "creep" ? 0.25 : enemyKind === "elite" ? 0.4 : 1;
    const fullTug = Math.round(baseStageTug * kindMult);
    if (battle && (fullWin || firstSeen || firstBossClear)) {
      rawTug = fullTug;
    } else if (battle) {
      rawTug = Math.max(1, Math.round(fullTug * STORY_REPEAT_PCT));
      storyRepeat = true;
      const day = utc7DayKey();
      if (String(stats.story_repeat_day || "") !== day) {
        stats.story_repeat_day = day;
        stats.story_repeat_tug = 0;
      }
      repeatCapLeft = Math.max(0, STORY_REPEAT_DAY_CAP - int(stats.story_repeat_tug));
    } else {
      rawTug = 0;
    }
    if (battle) {
      seen[stageKey] = 1;
      stats.story_stage_seen = seen;
    }
    if (won || (battleWon && enemyKind === "boss")) {
      clears[stageKey] = 1;
      stats.story_stage_clears = clears;
    }
  } else if (mode === "endless") {
    // Endless gold is a win reward: a lost battle still gives XP and wave records, no gold.
    rawTug = battleWon ? Math.max(12, Math.min(400, (endlessWave || stage) * 15)) : 0;
  } else if (mode === "event_active" || mode === "event_archive") {
    rawTug = Math.max(20, Math.round(Math.pow(Math.max(0, damage), 0.55) * 2.4));
  }
  const vipActive = await isVipActive(env, uid).catch(() => false);
  const vipTugMult = vipActive ? 1.15 : 1.0;
  let gainedTugriki = Math.max(
    0,
    Math.round(rawTug * coef * (1.0 + Number(tStats.tugriki_pct ?? 0)) * (1.0 + forkTugPct) * vipTugMult),
  );
  // Repeat story rewards are small and clamped to the remaining UTC+7 daily cap.
  if (storyRepeat) {
    gainedTugriki = Math.min(Math.max(1, gainedTugriki), repeatCapLeft);
    stats.story_repeat_tug = int(stats.story_repeat_tug) + gainedTugriki;
  }
  // Endless boss chest (every 5th wave node).
  if (mode === "endless" && battleWon && enemyKind === "boss") {
    gainedTugriki += Math.min(320, 12 * Math.max(1, endlessWave || 1));
  }
  if (mode === "endless") {
    const day = utc7DayKey();
    if (String(stats.endless_reward_day || "") !== day) {
      stats.endless_reward_day = day;
      stats.endless_reward_tug = 0;
    }
    const capLeft = Math.max(0, ENDLESS_REWARD_DAY_CAP - int(stats.endless_reward_tug));
    gainedTugriki = Math.min(gainedTugriki, capLeft);
    stats.endless_reward_tug = int(stats.endless_reward_tug) + gainedTugriki;
  }

  let xp = prof.xp + gainedXp;
  let lv = prof.level;
  let leveledUp = 0;
  while (lv < MAX_PROFILE_LEVEL) {
    const req = xpToNextLevel(lv);
    if (xp < req) break;
    xp -= req;
    lv += 1;
    leveledUp += 1;
  }

  stats.total_damage = int(stats.total_damage) + Math.max(0, damage);
  if (runId) {
    const sameRun = String(stats.score_run_id || "") === runId;
    stats.score_run_id = runId;
    stats.score_run_damage = Math.max(sameRun ? Math.max(0, int(stats.score_run_damage)) : 0, Math.max(0, runTotal));
    if (won) stats.score_won_run_id = runId;
  }
  if (mode === "story" && won && stage >= finalStage) stats.story_wins = int(stats.story_wins) + 1;
  if (mode === "endless") {
    stats.max_endless_wave = Math.max(int(stats.max_endless_wave), endlessWave || stage);
  }
  if (mode === "event_active" && eventId === "sonya_syphilis") {
    if (!runId || stats.sonya_last_run_id !== runId) {
      stats.sonya_runs = int(stats.sonya_runs) + 1;
    }
    if (runId) stats.sonya_last_run_id = runId;
  }
  if (mode === "event_archive" && won && winMetric) stats[winMetric] = int(stats[winMetric]) + 1;

  // Act I opens Act II; the boss kill of the act's final stage counts too.
  const act1Clear = mode === "story" && stage >= act1LastStage && (won || battleWon);
  if (act1Clear && difficulty > 0) stats.hardmode_act1_cleared = 1;
  const finalBossCleared = mode === "story" && stage >= finalStage && (won || (battleWon && enemyKind === "boss"));
  if (finalBossCleared && difficulty > 0) stats.hardmode_act2_cleared = 1;
  const clearedTanya = prof.story_cleared_tanya || act1Clear;
  let apBonus = prof.ascendancy_points_bonus;
  if (clearedTanya && apBonus < 2) apBonus = 2;

  // Act II (final stage): +2 AP milestone, once per profile. The claim table serializes
  // two concurrent final-stage wins so only one of them can add the AP.
  if (finalBossCleared && !stats.act2_cleared) {
    stats.act2_cleared = 1;
    if (await claimRunReward(env, uid, "act2-clear", "act2-ap")) apBonus = Math.min(8, apBonus + 2);
  }

  // Endless wave 20 pays no AP (decision 10); keep the flag for existing players.
  if (mode === "endless" && endlessWave >= 20 && !stats.endless_wave20) stats.endless_wave20 = 1;

  // AP follows the final boss kill, not the once-per-profile full-win reward.
  const hardmodeApGained = finalBossCleared
    ? hardmodeApGain(stats, difficulty)
    : 0;

  // First Act I clear pays 600 once per player. The reward claim row is the arbiter:
  // two concurrent act-boundary wins can read the same stale profile but only one INSERT wins.
  const firstClearBonus =
    act1Clear && !prof.story_cleared_tanya && (await claimRunReward(env, uid, "story-clear", "act1")) ? 600 : 0;
  const tugrikiDelta = gainedTugriki + firstClearBonus + bonusTugriki;

  applyDailyQuestProgress(stats, {
    bosses: battleWon && enemyKind === "boss" && damage > 0 ? 1 : 0,
    synergies: Math.max(0, synergiesTriggered),
    summons: Math.max(0, summonsSpawned),
    damage: Math.max(0, damage),
    endless_waves: mode === "endless" && battleWon ? 1 : 0,
    case_files: caseFilesClosed,
  });
  applyWeeklyQuestProgress(stats, {
    bosses: battleWon && enemyKind === "boss" && damage > 0 ? 1 : 0,
    synergies: Math.max(0, synergiesTriggered),
    damage: Math.max(0, damage),
  });

  // Only changed top-level stats keys are written; heroes/cosmetics are left untouched.
  const statsPatch: AnyObj = {};
  for (const [key, value] of Object.entries(stats)) {
    if (JSON.stringify(value) !== JSON.stringify(baseStats[key])) statsPatch[key] = value;
  }
  await saveMetaFields(env, uid, {
    xp,
    level: lv,
    tugrikiDelta,
    storyCleared: clearedTanya,
    statsPatch,
    apBonus,
  });

  // Campaign progress is additive: never let it fail the already-saved run rewards.
  if (mode === "story") {
    try {
      const actId = actForStage(stage);
      const bosses = (baseGameConfig().bosses as AnyObj[]) || [];
      const chapterBoss = bosses[Math.max(1, stage) - 1];
      const chapterCleared = won || (battleWon && enemyKind === "boss");
      if (chapterBoss?.id) {
        await recordCampaignProgress(env, uid, {
          actId: `act_${actId}`,
          chapterId: `chapter_${chapterBoss.id}`,
          heroId: prof.active_hero,
          unlocked: true,
          cleared: chapterCleared,
        });
      }
      if (chapterCleared && stage === lastStageOfAct(actId)) {
        await recordCampaignProgress(env, uid, {
          actId: `act_${actId}`,
          chapterId: "",
          heroId: prof.active_hero,
          unlocked: true,
          cleared: true,
        });
      }
    } catch {
      // Progress is a secondary record; the primary reward write above stands.
    }
  }

  let allyXp = 0;
  if (battleWon && (mode === "event_active" || mode === "event_archive")) allyXp = 45;
  else if (battleWon && enemyKind === "boss") allyXp = 35;
  else if (battleWon) allyXp = 15;
  let updatedAllies = null;
  if (allyXp) {
    try {
      updatedAllies = await awardAllyXp(env, uid, prof.active_allies, allyXp);
    } catch {
      // Secondary progression: never fail the already-saved run rewards.
    }
  }

  const inc: Record<string, number> = { total_damage: Math.max(0, damage) };
  inc.tugriki_earned = gainedTugriki + firstClearBonus + bonusTugriki;
  const closedCases = countClosedCases(stats);
  const mx: Record<string, number> = {
    max_endless_wave: int(stats.max_endless_wave),
    hardmode_best_tier: Math.max(0, int(stats.hardmode_best_tier)),
    hardmode_ap: Math.max(0, int(stats.hardmode_ap)),
    story_cases_closed: closedCases,
  };
  if (synergiesTriggered && combatMetricsFromLog) inc.synergies_triggered = synergiesTriggered;
  if (summonsSpawned && combatMetricsFromLog) inc.summons_spawned = summonsSpawned;
  if (mode === "story" && won && stage >= finalStage) {
    inc.story_wins = 1;
    if (starterLv1) inc.starter_lv1_story_win = 1;
  }
  if (mode === "event_active" && eventId === "sonya_syphilis") inc.sonya_runs = 1;
  if (mode === "event_archive" && won && winMetric) inc[winMetric] = 1;
  try {
    await syncAchievementMetrics(env, uid, inc, mx);
  } catch {
    // Secondary progression: never fail the already-saved run rewards.
  }

  let bpXpGained = 0;
  if (damage > 0 || battleWon || won) {
    const baseBp = mode === "story"
      ? (battleWon ? (enemyKind === "boss" ? 30 : 12) : 6)
      : mode === "endless"
        ? (battleWon ? 20 : 8)
        : 25;
    bpXpGained = Math.round(baseBp * (vipActive ? 1.1 : 1.0));
    await addSeasonPassXp(env, uid, bpXpGained).catch(() => undefined);
  }

  return {
    gained_xp: gainedXp,
    gained_tugriki: gainedTugriki,
    gained_clear_bonus: bonusTugriki,
    gained_bp_xp: bpXpGained,
    vip_active: vipActive,
    leveled_up: leveledUp,
    level: lv,
    xp,
    xp_next: xpToNextLevel(lv),
    tugriki: Math.max(0, prof.tugriki + tugrikiDelta),
    ally_xp: allyXp,
    allies: updatedAllies,
    hardmode_ap_gained: hardmodeApGained,
    ap_gained: hardmodeApGained,
  };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export async function adminUpdateMeta(
  env: Env,
  userId: number,
  field: string,
  value: number,
): Promise<AnyObj> {
  const uid = int(userId);
  const prof = await getOrCreateMetaProfile(env, uid);
  let xp = prof.xp;
  let lv = prof.level;
  let tug = prof.tugriki;
  let apBonus = prof.ascendancy_points_bonus;
  const stats: AnyObj = { ...prof.stats };
  const val = int(value);
  switch (field) {
    case "tugriki":
      tug = clamp(val, 0, 9999999);
      break;
    case "level":
      lv = clamp(val, 1, MAX_PROFILE_LEVEL);
      break;
    case "xp":
      xp = clamp(val, 0, 9999999);
      break;
    case "skill_points_bonus":
      stats.skill_points_bonus = clamp(val, 0, 999);
      break;
    case "ascendancy_points_bonus":
      apBonus = clamp(val, 0, 99);
      break;
    case "free_standard_cases":
      stats.free_standard_cases = clamp(val, 0, 999);
      break;
    default:
      return prof;
  }
  await saveMetaFields(env, uid, {
    xp,
    level: lv,
    tugriki: tug,
    unlockedHeroes: prof.unlocked_heroes,
    storyCleared: prof.story_cleared_tanya,
    selectedCosmetics: prof.selected_cosmetics,
    ownedCosmetics: prof.owned_cosmetics,
    stats,
    apBonus,
  });
  if (field === "tugriki") {
    await run(
      env,
      "UPDATE player_meta SET tugriki_paid = MIN(COALESCE(tugriki_paid, 0), tugriki) WHERE user_id = ?",
      uid,
    );
  }
  return getOrCreateMetaProfile(env, uid);
}

export async function adminMetaAction(env: Env, userId: number, action: string): Promise<string> {
  const uid = int(userId);
  const prof = await getOrCreateMetaProfile(env, uid);
  if (action === "all_heroes") {
    const allHeroes = HERO_ROSTER.map((h) => String(h.id));
    await saveMetaFields(env, uid, {
      xp: prof.xp,
      level: prof.level,
      tugriki: prof.tugriki,
      unlockedHeroes: allHeroes,
      storyCleared: true,
      selectedCosmetics: prof.selected_cosmetics,
      ownedCosmetics: prof.owned_cosmetics,
      stats: prof.stats,
      apBonus: prof.ascendancy_points_bonus,
    });
    return "Открыты все 6 ГГ (+доступ в Сюжет)";
  }
  if (action === "reset_tree") {
    await getTalentsState(env, uid);
    await run(
      env,
      `UPDATE player_talents SET unlocked_nodes='["origin"]', ascendancy_id='', ascendancy_nodes='[]',
       ascendancy_map='{}', reset_count=0, updated_at=CURRENT_TIMESTAMP WHERE user_id=?`,
      uid,
    );
    return "Дерево и Восхождение сброшены (счётчик сбросов = 0)";
  }
  if (action === "cards_1" || action === "cards_10") {
    const targetLv = action === "cards_10" ? 10 : 1;
    const statements = Object.keys(CARDS).map((cid) =>
      stmt(env, "INSERT OR REPLACE INTO player_cards (user_id, card_id, level) VALUES (?, ?, ?)", uid, cid, targetLv),
    );
    await batch(env, statements);
    return `Все карты выданы на Ур. ${targetLv}`;
  }
  if (action === "all_cosmetics") {
    const owned = [...prof.owned_cosmetics];
    for (const pool of Object.values(COSMETICS)) {
      for (const item of pool) {
        const cid = String(item.id || "");
        if (cid && !owned.includes(cid)) owned.push(cid);
      }
    }
    await saveMetaFields(env, uid, {
      xp: prof.xp,
      level: prof.level,
      tugriki: prof.tugriki,
      unlockedHeroes: prof.unlocked_heroes,
      storyCleared: prof.story_cleared_tanya,
      selectedCosmetics: prof.selected_cosmetics,
      ownedCosmetics: owned,
      stats: prof.stats,
      apBonus: prof.ascendancy_points_bonus,
    });
    return `Выдана вся косметика (${owned.length} шт.)`;
  }
  if (["ev_vlad_top3", "ev_vlad_top1", "ev_sonya_top3", "ev_sonya_top1"].includes(action)) {
    const evId = action.includes("vlad") ? "vlad_husband" : "sonya_syphilis";
    const rank = action.endsWith("top1") ? 1 : 3;
    const added = await grantEventRewards(env, uid, evId, rank);
    return `Выданы награды ${evId} (Топ-${rank}): +${added.length} предметов`;
  }
  return "Неизвестное действие";
}

export async function grantEventRewards(
  env: Env,
  userId: number,
  eventId: string,
  rank = 3,
): Promise<string[]> {
  const uid = int(userId);
  const prof = await getOrCreateMetaProfile(env, uid);
  const owned = [...prof.owned_cosmetics];
  let pool: string[];
  if (eventId === "vlad_husband") {
    pool = ["title_vlad_top3", "frame_top3_vhs", "back_top_gold"];
    if (rank === 1) pool.push("frame_vlad_top1", "title_vlad_top1");
  } else {
    pool = ["frame_top3_vhs", "title_top3_raid", "back_top_gold"];
    if (rank === 1) pool.push("frame_top1_crown", "title_top1_raid", "vfx_top_prism");
  }
  const added = pool.filter((cid) => !owned.includes(cid));
  if (added.length) {
    // Append to the live array instead of writing the stale snapshot list.
    const expr = added.reduce((sql) => `json_set(${sql}, '$[#]', ?)`, "COALESCE(owned_cosmetics, '[]')");
    await run(
      env,
      `UPDATE player_meta SET owned_cosmetics=${expr}, updated_at=CURRENT_TIMESTAMP WHERE user_id=?`,
      ...added,
      uid,
    );
  }
  return added;
}

// ---------------------------------------------------------------------------
// Public profile / progress / aggregate
// ---------------------------------------------------------------------------

function cosmeticSlot(cosmeticId: string): string | null {
  for (const [slot, pool] of Object.entries(COSMETICS)) {
    if (pool.some((item) => String(item.id) === cosmeticId)) return slot;
  }
  return null;
}

/** Read-only: never creates rows and returns null for unknown players. */
export async function getPublicPlayerProfile(env: Env, userId: number): Promise<AnyObj | null> {
  const uid = int(userId);
  const scoreRow = await first<Record<string, unknown>>(
    env,
    "SELECT display_name, username, best_score, wins_count, endless_best_wave, endless_best_score, act1_best_score, act1_best_difficulty, act2_best_score, act2_best_difficulty FROM game_scores WHERE user_id=?",
    uid,
  );
  const metaRow = await first<Record<string, unknown>>(
    env,
    "SELECT level, active_hero, selected_cosmetics, unlocked_heroes, stats FROM player_meta WHERE user_id=?",
    uid,
  );
  if (!scoreRow && !metaRow) return null;

  const activeHero = String(metaRow?.active_hero || "tanya");
  const stats = metaRow ? jval<AnyObj>(metaRow.stats, {}) : {};
  const unlocked = metaRow ? jval<string[]>(metaRow.unlocked_heroes, ["tanya"]) : ["tanya"];
  const talents = await loadTalents(env, uid, activeHero, false);
  const activeEntry = talents.ascMap[activeHero] || { id: "", nodes: [] };
  const cardRow = await first<{ c: number }>(env, "SELECT COUNT(*) AS c FROM player_cards WHERE user_id=?", uid);
  const achs = await getPlayerAchievements(env, uid);
  const bestTier = Math.max(0, int(stats.hardmode_best_tier ?? -1, -1));
  const act1Best = int(scoreRow?.act1_best_score);
  const act2Best = int(scoreRow?.act2_best_score);
  // Legacy rows with only best_score count as Act I, same as the board.
  const leaderboardScore = act1Best + act2Best > 0 ? act1Best + act2Best : int(scoreRow?.best_score);

  return {
    user_id: uid,
    display_name: String(scoreRow?.display_name || `Игрок #${uid}`),
    username: String(scoreRow?.username || ""),
    best_score: int(scoreRow?.best_score),
    wins_count: int(scoreRow?.wins_count),
    endless_best_wave: int(scoreRow?.endless_best_wave),
    endless_best_score: int(scoreRow?.endless_best_score),
    act1_best_score: act1Best,
    act1_best_difficulty: int(scoreRow?.act1_best_difficulty),
    act2_best_score: act2Best,
    act2_best_difficulty: int(scoreRow?.act2_best_difficulty),
    leaderboard_score: leaderboardScore,
    level: metaRow ? Math.max(1, int(metaRow.level, 1)) : 1,
    active_hero: activeHero,
    selected_cosmetics: metaRow
      ? { ...DEFAULT_COSMETICS, ...jval<Record<string, string>>(metaRow.selected_cosmetics, {}) }
      : { ...DEFAULT_COSMETICS },
    unlocked_heroes_count: unlocked.length,
    cards_owned: int(cardRow?.c) || STARTER_CARD_COUNT,
    achievements_done: achs.filter((a) => a.claimed || a.ready).length,
    achievements_total: achs.length,
    difficulty: bestTier,
    hardmode_ap: Math.max(0, int(stats.hardmode_ap)),
    computed_stats: computeTalentStats(talents.unlocked, activeEntry.id, activeEntry.nodes),
  };
}

export async function enrichLeaderboardDifficulty(env: Env, rows: AnyObj[]): Promise<AnyObj[]> {
  const list = rows || [];
  const ids = [...new Set(list.map((r) => int(r.user_id)).filter((id) => id > 0))];
  if (!ids.length) return list;
  try {
    const meta = await all<{ user_id: number; stats: string }>(
      env,
      `SELECT user_id, stats FROM player_meta WHERE user_id IN (${ids.map(() => "?").join(", ")})`,
      ...ids,
    );
    const info = new Map<number, { best: number; ap: number }>();
    for (const r of meta) {
      const st = jval<AnyObj>(r.stats, {});
      info.set(int(r.user_id), {
        best: Math.max(0, int(st.hardmode_best_tier ?? -1, -1)),
        ap: Math.max(0, int(st.hardmode_ap)),
      });
    }
    for (const row of list) {
      const { best, ap } = info.get(int(row.user_id)) || { best: 0, ap: 0 };
      // Per-act difficulties live on the row; the legacy single difficulty shows the max act tier.
      const actBest = Math.max(int(row.act1_best_difficulty), int(row.act2_best_difficulty));
      const shown = actBest > 0 ? actBest : best;
      row.difficulty = shown;
      row.difficulty_label = shown > 0 ? `+${shown}` : "Обычный";
      row.hardmode_ap = ap;
    }
  } catch {
    // Leaderboard must render even if the meta lookup fails.
  }
  return list;
}

export async function getHardmodeProgress(env: Env, userId: number): Promise<AnyObj> {
  const stats = (await getOrCreateMetaProfile(env, userId)).stats;
  const best = int(stats.hardmode_best_tier ?? -1, -1);
  const rawCleared = Array.isArray(stats.hardmode_cleared) ? stats.hardmode_cleared : [];
  const cleared = rawCleared
    .map((x: unknown) => String(x))
    .filter((s: string) => /^-?\d+$/.test(s))
    .map(Number)
    .sort((a: number, b: number) => a - b);
  return {
    best_tier: best,
    cleared_tiers: cleared,
    ap: Math.max(0, int(stats.hardmode_ap)),
    ap_cap: AP_CAP,
    next_tier: clampTier(best + 1),
  };
}

export async function getMetaAggregateStats(env: Env): Promise<AnyObj> {
  const row = await first<Record<string, unknown>>(
    env,
    "SELECT COUNT(*) AS c, COALESCE(SUM(tugriki), 0) AS t, COALESCE(MAX(level), 1) AS m FROM player_meta",
  );
  return {
    meta_players: int(row?.c),
    total_tugriki: int(row?.t),
    max_level: int(row?.m, 1),
  };
}

// ---------------------------------------------------------------------------
// Allies / loadout
// ---------------------------------------------------------------------------

export async function getPlayerAllies(env: Env, userId: number): Promise<AnyObj> {
  const uid = int(userId);
  const rows = await all<{ ally_id: string; level: number; xp: number }>(
    env,
    "SELECT ally_id, level, xp FROM player_allies WHERE user_id=?",
    uid,
  );
  const map = new Map(rows.map((r) => [String(r.ally_id), r]));
  const missing = [...ALLY_IDS].filter((aid) => !map.has(aid));
  if (missing.length) {
    // One multi-row statement instead of one query per ally: D1 counts every
    // statement against the per-invocation query budget.
    const values = missing.map(() => "(?, ?, 1, 0)").join(", ");
    await run(
      env,
      `INSERT OR IGNORE INTO player_allies (user_id, ally_id, level, xp) VALUES ${values}`,
      ...missing.flatMap((aid) => [uid, aid]),
    );
  }
  const out: AnyObj = {};
  for (const aid of Object.keys(ALLIES)) {
    const r = map.get(aid);
    const lv = r ? clamp(int(r.level, 1), 1, MAX_ALLY_LEVEL) : 1;
    const xp = r ? Math.max(0, int(r.xp)) : 0;
    out[aid] = { ally_id: aid, level: lv, xp, xp_next: allyXpToNext(lv) };
  }
  return out;
}

export async function awardAllyXp(
  env: Env,
  userId: number,
  allyIds: string[] | null,
  xpGain: number,
): Promise<AnyObj> {
  const uid = int(userId);
  const gain = Math.max(0, int(xpGain));
  const allies = await getPlayerAllies(env, uid);
  if (gain <= 0) return allies;
  const targets = [...new Set((allyIds || []).map(String).filter((aid) => ALLY_IDS.has(aid)))].slice(0, 2);
  if (!targets.length) return allies;

  const incStatements: D1PreparedStatement[] = targets.map((aid) =>
    stmt(env, "UPDATE player_allies SET xp = xp + ? WHERE user_id = ? AND ally_id = ?", gain, uid, aid),
  );
  await batch(env, incStatements);

  const updated = await getPlayerAllies(env, uid);
  const lvlStatements: D1PreparedStatement[] = [];
  for (const aid of targets) {
    const cur = updated[aid] as AnyObj;
    const origLv = int(cur.level, 1);
    let lv = origLv;
    let xp = int(cur.xp);
    let consumed = 0;
    while (lv < MAX_ALLY_LEVEL) {
      const req = allyXpToNext(lv);
      if (xp < req) break;
      xp -= req;
      consumed += req;
      lv += 1;
    }
    if (lv !== origLv) {
      if (lv >= MAX_ALLY_LEVEL) {
        lvlStatements.push(stmt(env, "UPDATE player_allies SET level = ?, xp = 0 WHERE user_id = ? AND ally_id = ? AND level = ?", MAX_ALLY_LEVEL, uid, aid, origLv));
      } else {
        lvlStatements.push(stmt(env, "UPDATE player_allies SET level = ?, xp = MAX(0, xp - ?) WHERE user_id = ? AND ally_id = ? AND level = ?", lv, consumed, uid, aid, origLv));
      }
    }
  }
  if (lvlStatements.length) await batch(env, lvlStatements);
  // Only re-read when a level actually changed; the map from the first read is current otherwise.
  return lvlStatements.length ? getPlayerAllies(env, uid) : updated;
}

export async function setActiveLoadout(
  env: Env,
  userId: number,
  heroId: string,
  allyIds: string[],
): Promise<AnyObj> {
  const uid = int(userId);
  const prof = await getOrCreateMetaProfile(env, uid);
  const hid = String(heroId);
  if (!prof.unlocked_heroes.includes(hid)) {
    return { ok: false, error: "Сначала откройте этого героя в Магазине" };
  }
  const clean: string[] = [];
  for (const aid of allyIds || []) {
    const a = String(aid);
    if (ALLY_IDS.has(a) && a !== hid && !clean.includes(a)) clean.push(a);
    if (clean.length >= 2) break;
  }
  if (!clean.length) {
    for (const aid of Object.keys(ALLIES)) {
      if (aid !== hid && clean.length < 2) clean.push(aid);
    }
  }
  await run(
    env,
    "UPDATE player_meta SET active_hero=?, active_allies=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?",
    hid,
    JSON.stringify(clean),
    uid,
  );
  return {
    ok: true,
    profile: await getOrCreateMetaProfile(env, uid),
    allies: await getPlayerAllies(env, uid),
    talents: await getTalentsState(env, uid),
  };
}

// ---------------------------------------------------------------------------
// Achievements
// ---------------------------------------------------------------------------

export async function getPlayerAchievements(env: Env, userId: number): Promise<AnyObj[]> {
  const uid = int(userId);
  const metaRow = await first<{ stats: unknown }>(env, "SELECT stats FROM player_meta WHERE user_id=?", uid);
  const rows = await all<{ achievement_id: string; progress: number; claimed: number }>(
    env,
    "SELECT achievement_id, progress, claimed FROM player_achievements WHERE user_id=?",
    uid,
  );
  const rowMap = new Map(rows.map((r) => [String(r.achievement_id), { progress: int(r.progress), claimed: Boolean(r.claimed) }]));
  const closedCases = metaRow ? countClosedCases(jval<AnyObj>(metaRow.stats, {})) : 0;
  const archive = ACH_BY_ID.get("ach_archive_12");
  const archiveTarget = Math.max(1, int(archive?.target));
  const archiveRow = rowMap.get("ach_archive_12");
  // Backfill progress up to the configured target. The write only touches progress
  // (claimed and rewards are never re-granted), so an old claim survives target growth.
  if (archive && closedCases >= archiveTarget && (!archiveRow || archiveRow.progress < archiveTarget)) {
    await syncAchievementMetrics(env, uid, {}, { story_cases_closed: closedCases });
    rowMap.set("ach_archive_12", {
      progress: Math.min(archiveTarget, closedCases),
      claimed: Boolean(archiveRow?.claimed),
    });
  }
  return ACHIEVEMENTS.map((ach) => {
    const row = rowMap.get(String(ach.id));
    const target = int(ach.target);
    const prog = row?.progress ?? 0;
    const claimed = row?.claimed ?? false;
    return {
      ...ach,
      progress: Math.min(target, prog),
      claimed,
      ready: prog >= target && !claimed,
    };
  });
}

export async function syncAchievementMetrics(
  env: Env,
  userId: number,
  increments: Record<string, number> = {},
  setMax: Record<string, number> = {},
): Promise<void> {
  const uid = int(userId);
  const inc = increments || {};
  const mx = setMax || {};
  const tracked = ACHIEVEMENTS.filter((a) => String(a.metric) in inc || String(a.metric) in mx);
  if (!tracked.length) return;
  const rows = tracked.map((ach) => {
    const metric = String(ach.metric);
    return {
      id: String(ach.id),
      target: Math.max(0, int(ach.target)),
      // Progress only grows: a negative/zero increment must not lower a stored value.
      step: Math.max(0, int(inc[metric])),
      // No floor for pure increments: progress and increments are non-negative.
      floor: metric in mx ? int(mx[metric]) : 0,
    };
  });
  const payload = JSON.stringify(rows);
  // Two statements instead of one per achievement: update existing rows first
  // (progress only grows, capped at target), then insert the missing ones. D1
  // counts every statement against the free per-invocation query budget.
  await batch(env, [
    stmt(
      env,
      `UPDATE player_achievements AS pa
          SET progress = MIN(json_extract(j.value, '$.target'), MAX(pa.progress + json_extract(j.value, '$.step'), json_extract(j.value, '$.floor')))
         FROM json_each(?) AS j
        WHERE pa.user_id = ? AND pa.achievement_id = json_extract(j.value, '$.id')`,
      payload,
      uid,
    ),
    stmt(
      env,
      `INSERT OR IGNORE INTO player_achievements (user_id, achievement_id, progress, claimed)
       SELECT ?, json_extract(j.value, '$.id'), MIN(json_extract(j.value, '$.target'), MAX(json_extract(j.value, '$.step'), json_extract(j.value, '$.floor'))), 0
         FROM json_each(?) AS j`,
      uid,
      payload,
    ),
  ]);
}

export async function claimAchievement(
  env: Env,
  userId: number,
  achievementId: string,
): Promise<AnyObj> {
  const uid = int(userId);
  const achId = String(achievementId);
  const ach = ACH_BY_ID.get(achId);
  if (!ach) return { ok: false, error: "Достижение не найдено" };
  const target = int(ach.target);

  const rewardTugriki = int(ach.reward_tugriki);
  const rewardZt = Math.max(0, int(ach.reward_tugriki_paid));
  const rewardCases = int(ach.reward_cases);
  const rawCosmetic = ach.reward_cosmetic ? String(ach.reward_cosmetic) : "";
  const cosmeticId = rawCosmetic && cosmeticSlot(rawCosmetic) ? rawCosmetic : "";

  // Atomic batch: reward payout + claim flag flip execute together so a failed
  // write cannot leave the achievement marked claimed without delivering rewards.
  await ensureMetaRow(env, uid);
  const results = await batch(env, [
    stmt(
      env,
      `UPDATE player_meta SET
         tugriki = MAX(0, tugriki + ?),
         tugriki_paid = MAX(0, COALESCE(tugriki_paid, 0) + ?),
         stats = json_set(COALESCE(stats, '{}'), '$.free_standard_cases',
           CAST(COALESCE(json_extract(stats, '$.free_standard_cases'), 0) + ? AS INTEGER)),
         owned_cosmetics = CASE
           WHEN ? != '' AND instr(COALESCE(owned_cosmetics, '[]'), ?) = 0
           THEN json_set(COALESCE(owned_cosmetics, '[]'), '$[#]', ?)
           ELSE owned_cosmetics END,
         updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ?
         AND EXISTS (
           SELECT 1 FROM player_achievements
           WHERE user_id = ? AND achievement_id = ? AND claimed = 0 AND progress >= ?
         )`,
      rewardTugriki + rewardZt,
      rewardZt,
      rewardCases,
      cosmeticId,
      JSON.stringify(cosmeticId),
      cosmeticId,
      uid,
      uid,
      achId,
      target,
    ),
    stmt(
      env,
      "UPDATE player_achievements SET claimed=1 WHERE user_id=? AND achievement_id=? AND claimed=0 AND progress>=?",
      uid,
      achId,
      target,
    ),
  ]);
  const changes = Number((results[1] as any)?.meta?.changes || 0);
  if (changes !== 1) {
    const row = await first<{ progress: number; claimed: number }>(
      env,
      "SELECT progress, claimed FROM player_achievements WHERE user_id=? AND achievement_id=?",
      uid,
      achId,
    );
    if (row?.claimed) return { ok: false, error: "Награда уже забрана" };
    return { ok: false, error: "Условие ещё не выполнено" };
  }
  return {
    ok: true,
    profile: await getOrCreateMetaProfile(env, uid),
    achievements: await getPlayerAchievements(env, uid),
  };
}

// ---------------------------------------------------------------------------
// Daily quests (3 quests/day in player_meta.stats.daily_quests, UTC+7 — the same game day as raid/endless)
// ---------------------------------------------------------------------------

interface DailyQuestDef {
  id: string;
  metric: "bosses" | "synergies" | "summons" | "damage" | "endless_waves" | "cases" | "case_files";
  title: string;
  goal: number;
  reward: number;
}

const DAILY_QUEST_POOL: DailyQuestDef[] = [
  { id: "dq_bosses", metric: "bosses", title: "Победи 2 боссов", goal: 2, reward: 100 },
  { id: "dq_synergy", metric: "synergies", title: "Активируй 3 синергии", goal: 3, reward: 90 },
  { id: "dq_summon", metric: "summons", title: "Призови 4 суммона", goal: 4, reward: 90 },
  { id: "dq_dmg", metric: "damage", title: "Нанеси 1 500 урона", goal: 1500, reward: 110 },
  { id: "dq_endless", metric: "endless_waves", title: "Пройди 3 волны в Бесконечности", goal: 3, reward: 120 },
  { id: "dq_cases", metric: "cases", title: "Открой 1 кейс", goal: 1, reward: 80 },
  { id: "dq_case_file", metric: "case_files", title: "Закрой 1 дело", goal: 1, reward: 120 },
];

export function ensureDailyQuests(stats: AnyObj, day = utc7DayKey()): { date: string; quests: AnyObj[] } {
  const cur = stats?.daily_quests;
  if (cur && cur.date === day && Array.isArray(cur.quests) && cur.quests.length === 3) {
    return cur;
  }
  const seed = [...day].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const closedCases = Object.values((stats?.story_stage_clears as Record<string, unknown>) || {}).filter((v) => Number(v) > 0).length;
  const pool = closedCases >= 12 ? DAILY_QUEST_POOL.filter((q) => q.id !== "dq_case_file") : [...DAILY_QUEST_POOL];
  const picked: AnyObj[] = [];
  let s = seed;
  for (let i = 0; i < 3 && pool.length; i += 1) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const def = pool.splice(s % pool.length, 1)[0];
    picked.push({ id: def.id, metric: def.metric, title: def.title, goal: def.goal, reward: def.reward, progress: 0, claimed: false });
  }
  const next = { date: day, quests: picked };
  if (stats) stats.daily_quests = next;
  return next;
}

export function applyDailyQuestProgress(stats: AnyObj, deltas: Partial<Record<DailyQuestDef["metric"], number>>): boolean {
  const dq = ensureDailyQuests(stats);
  let changed = false;
  for (const q of dq.quests) {
    const inc = Math.max(0, int(deltas[q.metric as DailyQuestDef["metric"]]));
    if (inc > 0 && !q.claimed && q.progress < q.goal) {
      q.progress = Math.min(q.goal, int(q.progress) + inc);
      changed = true;
    }
  }
  stats.daily_quests = dq;
  return changed;
}

export async function syncDailyQuests(
  env: Env,
  userId: number,
  deltas: Partial<Record<DailyQuestDef["metric"], number>>,
): Promise<void> {
  const uid = int(userId);
  // CAS on the exact stats snapshot: a full-object write from a stale read would
  // roll back endless counters, cosmetics or another quest's progress.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const rawRow = await first<{ raw_stats: string }>(
      env,
      "SELECT COALESCE(stats, '{}') AS raw_stats FROM player_meta WHERE user_id = ?",
      uid,
    );
    const expectedStats = rawRow?.raw_stats ?? "{}";
    const stats: AnyObj = { ...prof.stats };
    if (!applyDailyQuestProgress(stats, deltas)) return;
    const changed = await run(
      env,
      "UPDATE player_meta SET stats = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND COALESCE(stats, '{}') = ?",
      JSON.stringify(stats),
      uid,
      expectedStats,
    );
    if (changed === 1) return;
  }
}

export async function claimDailyQuest(env: Env, userId: number, questId: string): Promise<AnyObj> {
  const uid = int(userId);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const rawRow = await first<{ raw_stats: string }>(
      env,
      "SELECT COALESCE(stats, '{}') AS raw_stats FROM player_meta WHERE user_id = ?",
      uid,
    );
    const expectedStats = rawRow?.raw_stats ?? "{}";
    const stats: AnyObj = { ...prof.stats };
    const dq = ensureDailyQuests(stats);
    const q = dq.quests.find((x) => x.id === questId);
    if (!q) return { ok: false, error: "Задание не найдено" };
    if (q.claimed) return { ok: false, error: "Награда уже получена" };
    if (int(q.progress) < int(q.goal)) return { ok: false, error: "Задание ещё не выполнено" };

    q.claimed = true;
    stats.daily_quests = dq;
    const reward = int(q.reward);
    // CAS on the exact stats snapshot, crediting Tugriki in the same statement: a
    // concurrent claim can never re-credit a quest or lose another quest's flag.
    const changed = await run(
      env,
      "UPDATE player_meta SET stats = ?, tugriki = MAX(0, tugriki + ?), updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND COALESCE(stats, '{}') = ?",
      JSON.stringify(stats),
      reward,
      uid,
      expectedStats,
    );
    if (changed === 1) {
      await addSeasonPassXp(env, uid, 50).catch(() => undefined);
      const fresh = await getOrCreateMetaProfile(env, uid);
      return { ok: true, tugriki: fresh.tugriki, reward, bp_xp: 50, daily_quests: dq };
    }
  }
  return { ok: false, error: "Не удалось получить награду" };
}

// ---------------------------------------------------------------------------
// Weekly quests (4 quests/week, Monday UTC+7 reset — free 💠 ЗТ like Fortnite!)
// ---------------------------------------------------------------------------

interface WeeklyQuestDef {
  id: string;
  metric: "bosses" | "damage" | "synergies" | "cases";
  title: string;
  goal: number;
  reward_tugriki: number;
  reward_zt: number;
  bp_xp: number;
}

const WEEKLY_QUEST_POOL: WeeklyQuestDef[] = [
  { id: "wq_bosses", metric: "bosses", title: "Победи 10 боссов за неделю", goal: 10, reward_tugriki: 250, reward_zt: 35, bp_xp: 120 },
  { id: "wq_damage", metric: "damage", title: "Нанеси 10 000 урона за неделю", goal: 10000, reward_tugriki: 250, reward_zt: 35, bp_xp: 120 },
  { id: "wq_synergy", metric: "synergies", title: "Активируй 15 синергий за неделю", goal: 15, reward_tugriki: 200, reward_zt: 35, bp_xp: 120 },
  { id: "wq_cases", metric: "cases", title: "Открой 5 кейсов за неделю", goal: 5, reward_tugriki: 200, reward_zt: 35, bp_xp: 120 },
];

export function utc7WeekKey(now = Date.now()): string {
  const shifted = new Date(now + 7 * 3600_000);
  const dow = (shifted.getUTCDay() + 6) % 7; // Monday = 0
  shifted.setUTCDate(shifted.getUTCDate() - dow);
  return shifted.toISOString().slice(0, 10);
}

export function ensureWeeklyQuests(stats: AnyObj, week = utc7WeekKey()): { week: string; quests: AnyObj[] } {
  const cur = stats?.weekly_quests;
  if (cur && cur.week === week && Array.isArray(cur.quests) && cur.quests.length === WEEKLY_QUEST_POOL.length) {
    return cur;
  }
  const next = {
    week,
    quests: WEEKLY_QUEST_POOL.map((d) => ({
      id: d.id,
      metric: d.metric,
      title: d.title,
      goal: d.goal,
      reward_tugriki: d.reward_tugriki,
      reward_zt: d.reward_zt,
      bp_xp: d.bp_xp,
      progress: 0,
      claimed: false,
    })),
  };
  if (stats) stats.weekly_quests = next;
  return next;
}

export function applyWeeklyQuestProgress(stats: AnyObj, deltas: Partial<Record<WeeklyQuestDef["metric"], number>>): boolean {
  const wq = ensureWeeklyQuests(stats);
  let changed = false;
  for (const q of wq.quests) {
    const inc = Math.max(0, int(deltas[q.metric as WeeklyQuestDef["metric"]]));
    if (inc > 0 && !q.claimed && q.progress < q.goal) {
      q.progress = Math.min(q.goal, int(q.progress) + inc);
      changed = true;
    }
  }
  stats.weekly_quests = wq;
  return changed;
}

export async function syncWeeklyQuests(
  env: Env,
  userId: number,
  deltas: Partial<Record<WeeklyQuestDef["metric"], number>>,
): Promise<void> {
  const uid = int(userId);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const rawRow = await first<{ raw_stats: string }>(
      env,
      "SELECT COALESCE(stats, '{}') AS raw_stats FROM player_meta WHERE user_id = ?",
      uid,
    );
    const expectedStats = rawRow?.raw_stats ?? "{}";
    const stats: AnyObj = { ...prof.stats };
    if (!applyWeeklyQuestProgress(stats, deltas)) return;
    const changed = await run(
      env,
      "UPDATE player_meta SET stats = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND COALESCE(stats, '{}') = ?",
      JSON.stringify(stats),
      uid,
      expectedStats,
    );
    if (changed === 1) return;
  }
}

export async function claimWeeklyQuest(env: Env, userId: number, questId: string): Promise<AnyObj> {
  const uid = int(userId);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const rawRow = await first<{ raw_stats: string }>(
      env,
      "SELECT COALESCE(stats, '{}') AS raw_stats FROM player_meta WHERE user_id = ?",
      uid,
    );
    const expectedStats = rawRow?.raw_stats ?? "{}";
    const stats: AnyObj = { ...prof.stats };
    const wq = ensureWeeklyQuests(stats);
    const q = wq.quests.find((x) => x.id === questId);
    if (!q) return { ok: false, error: "Еженедельное задание не найдено" };
    if (q.claimed) return { ok: false, error: "Награда уже получена" };
    if (int(q.progress) < int(q.goal)) return { ok: false, error: "Задание ещё не выполнено" };

    q.claimed = true;
    stats.weekly_quests = wq;
    const rewardTug = Math.max(0, int(q.reward_tugriki));
    const rewardZt = Math.max(0, int(q.reward_zt));
    const bpXp = Math.max(0, int(q.bp_xp || 120));
    const changed = await run(
      env,
      `UPDATE player_meta
          SET stats = ?,
              tugriki = MAX(0, tugriki + ?),
              tugriki_paid = MAX(0, COALESCE(tugriki_paid, 0) + ?),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND COALESCE(stats, '{}') = ?`,
      JSON.stringify(stats),
      rewardTug + rewardZt,
      rewardZt,
      uid,
      expectedStats,
    );
    if (changed === 1) {
      await addSeasonPassXp(env, uid, bpXp).catch(() => undefined);
      const fresh = await getOrCreateMetaProfile(env, uid);
      return {
        ok: true,
        profile: fresh,
        tugriki: fresh.tugriki,
        tugriki_paid: fresh.tugriki_paid,
        reward_tugriki: rewardTug,
        reward_zt: rewardZt,
        bp_xp: bpXp,
        weekly_quests: wq,
      };
    }
  }
  return { ok: false, error: "Не удалось получить награду" };
}
