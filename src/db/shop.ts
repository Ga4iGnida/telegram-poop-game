import type { Env } from "../env";
import type { AnyObj } from "../types";
import { baseGameConfig } from "../game/config";
import { all, batch, first, jparse, run, stmt } from "./client";
import { addTugriki, getOrCreateMetaProfile, syncAchievementMetrics, syncDailyQuests } from "./meta";

const META = baseGameConfig().meta_config as AnyObj;
const CARDS = baseGameConfig().cards as Record<string, AnyObj>;

const MAX_CARD_LEVEL = Math.trunc(Number(META.max_card_level ?? 10));
const DAILY_SHOP_PRICES = (META.daily_shop_prices ?? {}) as Record<string, number>;
const DAILY_SHOP_REROLL_COSTS: number[] = Array.isArray(META.daily_shop_reroll_costs) && META.daily_shop_reroll_costs.length
  ? META.daily_shop_reroll_costs.map(Number)
  : [50, 100, 200, 400];
const DUPLICATE_TUGRIKI = (META.duplicate_tugriki ?? {}) as Record<string, number>;
const CASE_BANNERS = (META.case_banners ?? {}) as Record<string, AnyObj>;

function todayKey(): string {
  // Shop day rolls over at 00:00 UTC+7, the same game day as raid/endless.
  return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
}

function randInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % maxExclusive;
}

function rand(): number {
  return randInt(0x100000000) / 0x100000000;
}

export async function getPlayerCards(env: Env, userId: number): Promise<Record<string, number>> {
  const uid = Number(userId);
  const rows = await all<{ card_id: string; level: number }>(
    env,
    "SELECT card_id, level FROM player_cards WHERE user_id = ?",
    uid,
  );
  const owned: Record<string, number> = {};
  for (const r of rows) {
    owned[String(r.card_id)] = Math.max(1, Math.min(MAX_CARD_LEVEL, Math.trunc(Number(r.level) || 1)));
  }
  if (rows.length) return owned;

  const starters = Object.keys(CARDS).filter((id) => CARDS[id]?.starter);
  if (starters.length) {
    const values = starters.map(() => "(?, ?, 1)").join(", ");
    await run(
      env,
      `INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES ${values}`,
      ...starters.flatMap((id) => [uid, id]),
    );
    for (const id of starters) owned[id] = 1;
  }
  return owned;
}

function buildDailySlots(owned: Record<string, number>): AnyObj[] {
  const allCards = Object.values(CARDS);
  let notMax = allCards.filter((c) => (owned[String(c.id)] ?? 0) < MAX_CARD_LEVEL);
  if (!notMax.length) notMax = allCards;

  const pickByRarity = (rarities: string[], used: Set<string>): AnyObj => {
    let pool = notMax.filter((c) => rarities.includes(String(c.rarity ?? "common")) && !used.has(String(c.id)));
    if (!pool.length) pool = notMax.filter((c) => !used.has(String(c.id)));
    if (!pool.length) pool = notMax;
    return pool[randInt(pool.length)];
  };

  const wanted: string[][] = [
    ["common"],
    ["common"],
    ["rare"],
    ["rare"],
    ["epic"],
    rand() < 0.25 ? ["legendary"] : ["epic", "rare"],
  ];
  const used = new Set<string>();
  const discIdx = randInt(wanted.length);
  return wanted.map((rar, idx) => {
    const c = pickByRarity(rar, used);
    used.add(String(c.id));
    const rarity = String(c.rarity ?? "common");
    const basePrice = Math.trunc(Number(DAILY_SHOP_PRICES[rarity] ?? 60));
    const discount = idx === discIdx ? 20 : 0;
    return {
      slot: idx,
      card_id: String(c.id),
      rarity,
      base_price: basePrice,
      discount_pct: discount,
      price: Math.round((basePrice * (100 - discount)) / 100),
      bought: false,
    };
  });
}

export async function getDailyShop(env: Env, userId: number): Promise<AnyObj> {
  const uid = Number(userId);
  const day = todayKey();
  type ShopRow = { slots: string | null; reroll_count: number | null };
  let row = await first<ShopRow>(
    env,
    "SELECT slots, reroll_count FROM player_daily_shop WHERE user_id = ? AND shop_date = ?",
    uid,
    day,
  );
  if (!row) {
    const owned = await getPlayerCards(env, uid);
    await run(
      env,
      "INSERT OR IGNORE INTO player_daily_shop (user_id, shop_date, slots, reroll_count) VALUES (?, ?, ?, 0)",
      uid,
      day,
      JSON.stringify(buildDailySlots(owned)),
    );
    row = await first<ShopRow>(
      env,
      "SELECT slots, reroll_count FROM player_daily_shop WHERE user_id = ? AND shop_date = ?",
      uid,
      day,
    );
  }
  const slots = jparse<AnyObj[]>(row?.slots, []);
  const rerolls = Math.max(0, Math.trunc(Number(row?.reroll_count ?? 0)));
  const rerollCost = DAILY_SHOP_REROLL_COSTS[Math.min(rerolls, DAILY_SHOP_REROLL_COSTS.length - 1)];
  return { shop_date: day, slots, reroll_count: rerolls, reroll_cost: rerollCost };
}

export async function rerollDailyShop(env: Env, userId: number): Promise<AnyObj> {
  const uid = Number(userId);
  const owned = await getPlayerCards(env, uid);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const shop = await getDailyShop(env, uid);
    const cost = Math.trunc(Number(shop.reroll_cost));
    if (Number(prof.tugriki) < cost) return { ok: false, error: `Нужно ${cost} Тугриков` };

    const paid = await run(
      env,
      "UPDATE player_meta SET tugriki = tugriki - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND tugriki >= ?",
      cost,
      uid,
      cost,
    );
    if (paid === 0) return { ok: false, error: `Нужно ${cost} Тугриков` };

    // CAS on reroll_count: two overlapping rerolls cannot both claim the same cheap tier.
    const claimed = await run(
      env,
      "UPDATE player_daily_shop SET slots = ?, reroll_count = ? WHERE user_id = ? AND shop_date = ? AND COALESCE(reroll_count, 0) = ?",
      JSON.stringify(buildDailySlots(owned)),
      Number(shop.reroll_count) + 1,
      uid,
      String(shop.shop_date),
      Number(shop.reroll_count),
    );
    if (claimed > 0) {
      const fresh = await getOrCreateMetaProfile(env, uid);
      return { ok: true, shop: await getDailyShop(env, uid), tugriki: Number(fresh.tugriki) };
    }
    // Lost the race: refund and retry at the now-higher price.
    await addTugriki(env, uid, cost);
  }
  return { ok: false, error: "Не удалось обновить магазин" };
}

function buildGrantCardStep(
  env: Env,
  uid: number,
  cardId: string,
  owned: Record<string, number>,
  stmts: D1PreparedStatement[],
): AnyObj {
  const card = CARDS[cardId] ?? {};
  const rarity = String(card.rarity ?? "common");
  const name = String(card.name ?? cardId);
  if (!(cardId in owned)) {
    owned[cardId] = 1;
    stmts.push(stmt(env, "INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES (?, ?, 1)", uid, cardId));
    return { card_id: cardId, name, rarity, status: "new", level: 1, tugriki: 0 };
  }
  const curLv = owned[cardId];
  if (curLv < MAX_CARD_LEVEL) {
    const newLv = curLv + 1;
    owned[cardId] = newLv;
    // Atomic increment: two concurrent opens must not overwrite each other's level.
    stmts.push(stmt(env, "UPDATE player_cards SET level = MIN(?, level + 1) WHERE user_id = ? AND card_id = ?", MAX_CARD_LEVEL, uid, cardId));
    return { card_id: cardId, name, rarity, status: "upgrade", level: newLv, tugriki: 0 };
  }
  const refund = Math.trunc(Number(DUPLICATE_TUGRIKI[rarity] ?? 15));
  stmts.push(stmt(env, "UPDATE player_meta SET tugriki = tugriki + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?", refund, uid));
  return { card_id: cardId, name, rarity, status: "duplicate_max", level: MAX_CARD_LEVEL, tugriki: refund };
}

async function syncCollectionAchievements(env: Env, uid: number): Promise<void> {
  const owned = await getPlayerCards(env, uid);
  let legendaries = 0;
  let maxed = 0;
  for (const [cid, lv] of Object.entries(owned)) {
    if (CARDS[cid]?.rarity === "legendary") legendaries += 1;
    if (lv >= MAX_CARD_LEVEL) maxed += 1;
  }
  await syncAchievementMetrics(env, uid, {}, { legendaries_owned: legendaries, cards_at_max: maxed });
}

export async function buyDailyShopSlot(env: Env, userId: number, slotIdx: number): Promise<AnyObj> {
  const uid = Number(userId);
  const idx = Math.trunc(Number(slotIdx));
  const shop = await getDailyShop(env, uid);
  const slots = shop.slots as AnyObj[];
  if (!(idx >= 0 && idx < slots.length)) return { ok: false, error: "Слот не найден" };
  const slot = slots[idx];
  if (slot?.bought) return { ok: false, error: "Карта уже куплена сегодня" };

  const prof = await getOrCreateMetaProfile(env, uid);
  const price = Math.trunc(Number(slot.price));
  if (Number(prof.tugriki) < price) return { ok: false, error: `Нужно ${price} Тугриков` };

  const paid = await run(
    env,
    "UPDATE player_meta SET tugriki = tugriki - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND tugriki >= ?",
    price,
    uid,
    price,
  );
  if (paid === 0) return { ok: false, error: `Нужно ${price} Тугриков` };

  // Claim the slot in the same statement that flips `bought`, so a card is never granted twice.
  const boughtPath = `$[${idx}].bought`;
  const claimed = await run(
    env,
    `UPDATE player_daily_shop
        SET slots = json_set(slots, ?, json('true'))
      WHERE user_id = ? AND shop_date = ?
        AND COALESCE(json_extract(slots, ?), 0) = 0`,
    boughtPath,
    uid,
    String(shop.shop_date),
    boughtPath,
  );
  if (claimed === 0) {
    // shortcut: refund after a lost claim is a second write (D1 has no interactive transactions).
    await addTugriki(env, uid, price);
    return { ok: false, error: "Карта уже куплена сегодня" };
  }

  const owned = await getPlayerCards(env, uid);
  const stmts: D1PreparedStatement[] = [];
  const grant = buildGrantCardStep(env, uid, String(slot.card_id), owned, stmts);
  await batch(env, stmts);
  await syncCollectionAchievements(env, uid);
  const fresh = await getOrCreateMetaProfile(env, uid);
  return {
    ok: true,
    grant,
    shop: await getDailyShop(env, uid),
    cards: await getPlayerCards(env, uid),
    tugriki: Number(fresh.tugriki),
  };
}

export async function getPityStates(env: Env, userId: number): Promise<Record<string, AnyObj>> {
  const uid = Number(userId);
  type PityRow = {
    pulls_since_rare: number | null;
    pulls_since_epic: number | null;
    pulls_since_leg: number | null;
    guaranteed_featured: number | null;
  };
  const out: Record<string, AnyObj> = {};
  for (const bid of Object.keys(CASE_BANNERS)) {
    const banner = CASE_BANNERS[bid];
    let row = await first<PityRow>(
      env,
      "SELECT pulls_since_rare, pulls_since_epic, pulls_since_leg, guaranteed_featured FROM player_gacha_pity WHERE user_id = ? AND banner_id = ?",
      uid,
      bid,
    );
    if (!row) {
      await run(env, "INSERT OR IGNORE INTO player_gacha_pity (user_id, banner_id) VALUES (?, ?)", uid, bid);
      row = { pulls_since_rare: 0, pulls_since_epic: 0, pulls_since_leg: 0, guaranteed_featured: 0 };
    }
    out[bid] = {
      banner_id: bid,
      pulls_since_rare: Math.trunc(Number(row.pulls_since_rare ?? 0)),
      pulls_since_epic: Math.trunc(Number(row.pulls_since_epic ?? 0)),
      pulls_since_leg: Math.trunc(Number(row.pulls_since_leg ?? 0)),
      leg_hard_pity: Math.trunc(Number(banner.leg_hard_pity)),
      guaranteed_featured: Boolean(row.guaranteed_featured),
    };
  }
  return out;
}

function rollRarityNoPity(banner: AnyObj, legProb: number): string {
  const odds = (banner.odds ?? {}) as Record<string, number>;
  const epicProb = Number(odds.epic ?? 0);
  const rareProb = Number(odds.rare ?? 0);
  const roll = rand();
  if (roll < legProb) return "legendary";
  if (roll < legProb + epicProb) return "epic";
  if (roll < legProb + epicProb + rareProb) return "rare";
  return "common";
}

export async function openCaseBanner(env: Env, userId: number, bannerId: string, openCount = 1): Promise<AnyObj> {
  const uid = Number(userId);
  // Own-property check: `__proto__`/`constructor` must not resolve to Object.prototype.
  if (!Object.hasOwn(CASE_BANNERS, bannerId)) return { ok: false, error: "Кейс не найден" };
  const banner = CASE_BANNERS[bannerId];
  const pulls = openCount === 5 ? 5 : 1;

  const prof = await getOrCreateMetaProfile(env, uid);
  const stats = (prof.stats ?? {}) as AnyObj;
  const freeBefore = bannerId === "standard" ? Math.max(0, Math.trunc(Number(stats.free_standard_cases ?? 0))) : 0;
  const price = Math.trunc(Number(banner.price));
  const refundFree = async (count: number): Promise<void> => {
    if (count <= 0) return;
    await run(
      env,
      `UPDATE player_meta
          SET stats = json_set(COALESCE(stats, '{}'), '$.free_standard_cases',
                CAST(COALESCE(json_extract(stats, '$.free_standard_cases'), 0) + ? AS INTEGER)),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      count,
      uid,
    );
  };

  // Balance gate before any free case is spent: a failed 5x open must not burn free cases.
  const plannedPaid = pulls - Math.min(pulls, freeBefore);
  const plannedCost = price * plannedPaid;
  if (Number(prof.tugriki) < plannedCost) return { ok: false, error: `Нужно ${plannedCost} Тугриков` };

  let usedFreeCount = 0;
  if (freeBefore > 0) {
    const spendFree = Math.min(pulls, freeBefore);
    const consumed = await run(
      env,
      `UPDATE player_meta
          SET stats = json_set(COALESCE(stats, '{}'), '$.free_standard_cases',
                CAST(COALESCE(json_extract(stats, '$.free_standard_cases'), 0) - ? AS INTEGER)),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND COALESCE(json_extract(stats, '$.free_standard_cases'), 0) >= ?`,
      spendFree,
      uid,
      spendFree,
    );
    if (consumed > 0) usedFreeCount = spendFree;
  }

  const paidPulls = pulls - usedFreeCount;
  const totalCost = price * paidPulls;
  if (totalCost > 0) {
    const paid = await run(
      env,
      "UPDATE player_meta SET tugriki = tugriki - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND tugriki >= ?",
      totalCost,
      uid,
      totalCost,
    );
    if (paid === 0) {
      await refundFree(usedFreeCount);
      return { ok: false, error: `Нужно ${totalCost} Тугриков` };
    }
  }

  const overallOdds = (banner.odds ?? {}) as Record<string, number>;
  const softPity = Number(banner.leg_soft_pity);
  const hardPity = Number(banner.leg_hard_pity);
  const cardsPerCase = Math.trunc(Number(banner.cards_count ?? 3));
  const rateUp = new Set<string>(Array.isArray(banner.rate_up_cards) ? banner.rate_up_cards.map(String) : []);
  const rank: Record<string, number> = { common: 0, rare: 1, epic: 2, legendary: 3 };
  const allIds = Object.keys(CARDS);
  let highestRarity = "common";
  let rewards: AnyObj[] = [];
  let batchStmts: D1PreparedStatement[] = [];
  let pityClaimed = false;

  // Claim the pity snapshot before any card is granted: two overlapping opens must not
  // both pay out a legendary on the same hard-pity threshold.
  for (let attempt = 0; attempt < 3 && !pityClaimed; attempt += 1) {
    const [pityMap, owned] = await Promise.all([getPityStates(env, uid), getPlayerCards(env, uid)]);
    const prevPity = Object.hasOwn(pityMap, bannerId) ? pityMap[bannerId] : {};
    const pity: AnyObj = {
      pulls_since_rare: Math.max(0, Math.trunc(Number(prevPity.pulls_since_rare ?? 0))),
      pulls_since_epic: Math.max(0, Math.trunc(Number(prevPity.pulls_since_epic ?? 0))),
      pulls_since_leg: Math.max(0, Math.trunc(Number(prevPity.pulls_since_leg ?? 0))),
      guaranteed_featured: Boolean(prevPity.guaranteed_featured),
    };
    const expected = { ...pity };
    highestRarity = "common";
    rewards = [];
    batchStmts = [];

    for (let pIdx = 0; pIdx < pulls; pIdx += 1) {
      // Guarantee counts opened cases, not granted cards.
      pity.pulls_since_rare += 1;
      pity.pulls_since_epic += 1;
      pity.pulls_since_leg += 1;

      let legProb = Number(overallOdds.legendary ?? 0);
      if (pity.pulls_since_leg >= softPity) {
        const span = Math.max(1, hardPity - softPity);
        const step = pity.pulls_since_leg - softPity + 1;
        legProb = Math.min(0.85, legProb + (0.65 * step) / span);
      }

      const rolled: string[] = [];
      for (let i = 0; i < cardsPerCase; i += 1) rolled.push(rollRarityNoPity(banner, legProb));

      if (pity.pulls_since_leg >= hardPity && !rolled.includes("legendary")) {
        rolled[0] = "legendary";
      } else if (pity.pulls_since_epic >= Number(banner.epic_pity) && !rolled.some((r) => r === "epic" || r === "legendary")) {
        rolled[0] = "epic";
      } else if (pity.pulls_since_rare >= Number(banner.rare_pity) && !rolled.some((r) => r === "rare" || r === "epic" || r === "legendary")) {
        rolled[0] = "rare";
      }

      if (rolled.includes("legendary")) {
        pity.pulls_since_leg = 0;
        pity.pulls_since_epic = 0;
        pity.pulls_since_rare = 0;
      } else if (rolled.includes("epic")) {
        pity.pulls_since_epic = 0;
        pity.pulls_since_rare = 0;
      } else if (rolled.includes("rare")) {
        pity.pulls_since_rare = 0;
      }

      for (const rarity of rolled) {
        if (rank[rarity] > rank[highestRarity]) highestRarity = rarity;
        let pool = allIds.filter((id) => String(CARDS[id].rarity ?? "common") === rarity);
        if (!pool.length) pool = allIds;
        if (rarity === "legendary" && rateUp.size) {
          const ruPool = pool.filter((id) => rateUp.has(id));
          if (ruPool.length) {
            if (pity.guaranteed_featured) {
              pool = ruPool;
              pity.guaranteed_featured = false;
            } else if (rand() < 0.5) {
              pool = ruPool;
            } else {
              pity.guaranteed_featured = true;
            }
          }
        } else if (rateUp.size) {
          // Non-legendary rate-up: featured ids get weight 3 (three tickets in the pool).
          pool = pool.flatMap((id) => (rateUp.has(id) ? [id, id, id] : [id]));
        }
        rewards.push(buildGrantCardStep(env, uid, pool[randInt(pool.length)], owned, batchStmts));
      }
    }

    const claimed = await run(
      env,
      `UPDATE player_gacha_pity
          SET pulls_since_rare = ?, pulls_since_epic = ?, pulls_since_leg = ?, guaranteed_featured = ?
        WHERE user_id = ? AND banner_id = ?
          AND COALESCE(pulls_since_rare, 0) = ? AND COALESCE(pulls_since_epic, 0) = ?
          AND COALESCE(pulls_since_leg, 0) = ? AND COALESCE(guaranteed_featured, 0) = ?`,
      pity.pulls_since_rare,
      pity.pulls_since_epic,
      pity.pulls_since_leg,
      pity.guaranteed_featured ? 1 : 0,
      uid,
      bannerId,
      expected.pulls_since_rare,
      expected.pulls_since_epic,
      expected.pulls_since_leg,
      expected.guaranteed_featured ? 1 : 0,
    );
    pityClaimed = claimed > 0;
  }

  if (!pityClaimed) {
    // Lost every pity race: refund the purchase and any free case consumed above.
    if (totalCost > 0) await addTugriki(env, uid, totalCost);
    await refundFree(usedFreeCount);
    return { ok: false, error: "Кейс не открылся, попробуйте ещё раз" };
  }

  batchStmts.push(
    stmt(
      env,
      `UPDATE player_meta
          SET stats = json_set(COALESCE(stats, '{}'), '$.cases_opened',
                CAST(COALESCE(json_extract(stats, '$.cases_opened'), 0) + ? AS INTEGER)),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      pulls,
      uid,
    ),
  );
  await batch(env, batchStmts);
  await syncAchievementMetrics(env, uid, { cases_opened: pulls });
  await syncCollectionAchievements(env, uid);
  await syncDailyQuests(env, uid, { cases: pulls });

  const fresh = await getOrCreateMetaProfile(env, uid);
  return {
    ok: true,
    banner_id: bannerId,
    count: pulls,
    used_free: usedFreeCount > 0,
    highest_rarity: highestRarity,
    rewards,
    pity: await getPityStates(env, uid),
    cards: await getPlayerCards(env, uid),
    tugriki: Number(fresh.tugriki),
    free_standard_cases: Math.max(0, Math.trunc(Number(((fresh.stats ?? {}) as AnyObj).free_standard_cases ?? 0))),
  };
}
