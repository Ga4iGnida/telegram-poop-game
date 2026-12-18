import type { Env } from "../env";
import type { AnyObj } from "../types";
import { baseGameConfig } from "../game/config";
import { all, batch, first, jparse, run, stmt } from "./client";
import { addTugriki, getOrCreateMetaProfile, syncAchievementMetrics, syncDailyQuests, syncWeeklyQuests } from "./meta";
import { addSeasonPassXp, tryConsumeVipFreeReroll } from "./monetization";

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

const STARTER_CARD_IDS = Object.keys(CARDS).filter((id) => CARDS[id]?.starter);

export async function seedStarterCards(env: Env, userId: number): Promise<void> {
  if (!STARTER_CARD_IDS.length) return;
  const uid = Number(userId);
  const values = STARTER_CARD_IDS.map(() => "(?, ?, 1)").join(", ");
  await run(
    env,
    `INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES ${values}`,
    ...STARTER_CARD_IDS.flatMap((id) => [uid, id]),
  );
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
  if (!rows.length) {
    for (const id of STARTER_CARD_IDS) owned[id] = 1;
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
  const shop0 = await getDailyShop(env, uid);
  if (await tryConsumeVipFreeReroll(env, uid)) {
    await run(
      env,
      "UPDATE player_daily_shop SET slots = ? WHERE user_id = ? AND shop_date = ?",
      JSON.stringify(buildDailySlots(owned)),
      uid,
      String(shop0.shop_date),
    );
    const fresh = await getOrCreateMetaProfile(env, uid);
    return { ok: true, used_vip_free: true, shop: await getDailyShop(env, uid), tugriki: Number(fresh.tugriki) };
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const shop = await getDailyShop(env, uid);
    const cost = Math.trunc(Number(shop.reroll_cost));
    if (Number(prof.tugriki) < cost) return { ok: false, error: `Нужно ${cost} Тугриков` };

    const paid = await run(
      env,
      "UPDATE player_meta SET tugriki = tugriki - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND (tugriki - COALESCE(tugriki_paid, 0)) >= ?",
      cost,
      uid,
      cost,
    );
    if (paid === 0) return { ok: false, error: `Нужно ${cost} заработанных Тугриков` };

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
  guard?: { sql: string; args: unknown[] },
  refundPaid = false,
): AnyObj {
  const card = CARDS[cardId] ?? {};
  const rarity = String(card.rarity ?? "common");
  const name = String(card.name ?? cardId);
  const guarded = (sql: string, args: unknown[]) => stmt(env, sql, ...args);
  if (!(cardId in owned)) {
    owned[cardId] = 1;
    stmts.push(guard
      ? guarded(`INSERT OR IGNORE INTO player_cards (user_id, card_id, level) SELECT ?, ?, 1 WHERE ${guard.sql}`, [uid, cardId, ...guard.args])
      : stmt(env, "INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES (?, ?, 1)", uid, cardId));
    return { card_id: cardId, name, rarity, status: "new", level: 1, tugriki: 0 };
  }
  const curLv = owned[cardId];
  if (curLv < MAX_CARD_LEVEL) {
    const newLv = curLv + 1;
    owned[cardId] = newLv;
    // Upsert: a starter card can be owned without a row (getPlayerCards seeds it
    // virtually), so a plain UPDATE would silently grant nothing. The upsert also
    // keeps two concurrent opens from overwriting each other's level.
    stmts.push(guard
      ? guarded(
        `INSERT INTO player_cards (user_id, card_id, level) SELECT ?, ?, ? WHERE ${guard.sql}
         ON CONFLICT(user_id, card_id) DO UPDATE SET level = MIN(?, player_cards.level + 1)`,
        [uid, cardId, newLv, ...guard.args, MAX_CARD_LEVEL],
      )
      : stmt(
        env,
        `INSERT INTO player_cards (user_id, card_id, level) VALUES (?, ?, ?)
         ON CONFLICT(user_id, card_id) DO UPDATE SET level = MIN(?, player_cards.level + 1)`,
        uid,
        cardId,
        newLv,
        MAX_CARD_LEVEL,
      ));
    return { card_id: cardId, name, rarity, status: "upgrade", level: newLv, tugriki: 0 };
  }
  const refund = Math.trunc(Number(DUPLICATE_TUGRIKI[rarity] ?? 15));
  if (refundPaid) {
    stmts.push(guard
      ? guarded(`UPDATE player_meta SET tugriki = tugriki + ?, tugriki_paid = COALESCE(tugriki_paid, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND ${guard.sql}`, [refund, refund, uid, ...guard.args])
      : stmt(env, "UPDATE player_meta SET tugriki = tugriki + ?, tugriki_paid = COALESCE(tugriki_paid, 0) + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?", refund, refund, uid));
  } else {
    stmts.push(guard
      ? guarded(`UPDATE player_meta SET tugriki = tugriki + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND ${guard.sql}`, [refund, uid, ...guard.args])
      : stmt(env, "UPDATE player_meta SET tugriki = tugriki + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?", refund, uid));
  }
  return { card_id: cardId, name, rarity, status: "duplicate_max", level: MAX_CARD_LEVEL, tugriki: refund, refund_paid: refundPaid };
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

type PurchaseRow = {
  purchase_id: string;
  status: string;
  paid: number | null;
  price: number | null;
  result_json: string | null;
  lease_token?: string | null;
  lease_generation?: number | null;
  kind?: string;
};

function completedPurchase(grant: AnyObj, shop: AnyObj, cards: AnyObj, tugriki: number): AnyObj {
  return { ok: true, grant, shop, cards, tugriki };
}

export async function buyDailyShopSlot(env: Env, userId: number, slotIdx: number): Promise<AnyObj> {
  const uid = Number(userId);
  const idx = Math.trunc(Number(slotIdx));
  const shop = await getDailyShop(env, uid);
  const slots = shop.slots as AnyObj[];
  if (!(idx >= 0 && idx < slots.length)) return { ok: false, error: "Слот не найден" };
  const slot = slots[idx];

  const prof = await getOrCreateMetaProfile(env, uid);
  const price = Math.trunc(Number(slot.price));
  const earnedTugriki = Math.max(0, Number(prof.tugriki || 0) - Number(prof.tugriki_paid || 0));
  if (earnedTugriki < price) return { ok: false, error: `Нужно ${price} Тугриков` };

  // Stable idempotency key: a retried request returns the stored grant instead
  // of charging again, including when the first response was lost.
  const purchaseId = `daily:${shop.shop_date}:${shop.reroll_count}:${idx}:${slot.card_id}`.slice(0, 180);
  const loadPurchase = () => first<PurchaseRow>(
    env,
    "SELECT purchase_id, status, paid, price, result_json, kind, lease_token, lease_generation FROM game_shop_purchases WHERE user_id = ? AND purchase_id = ?",
    uid,
    purchaseId,
  );
  const responseAfterCompleted = async (row: PurchaseRow): Promise<AnyObj> => {
    if (row.kind && row.kind !== "daily_card") return { ok: false, error: "purchase_id_conflict" };
    const grant = jparse<AnyObj | null>(row.result_json, null);
    if (!grant) return { ok: false, error: "Карта уже куплена сегодня" };
    const fresh = await getOrCreateMetaProfile(env, uid);
    return completedPurchase(grant, await getDailyShop(env, uid), await getPlayerCards(env, uid), Number(fresh.tugriki));
  };

  let purchase = await loadPurchase();
  if (purchase?.status === "completed") return responseAfterCompleted(purchase);
  if (purchase?.status === "failed") return { ok: false, error: "Покупка не удалась, попробуйте ещё раз" };
  if (!purchase && slot?.bought) return { ok: false, error: "Карта уже куплена сегодня" };
  if (!purchase) {
    await run(
      env,
      `INSERT OR IGNORE INTO game_shop_purchases
         (user_id, purchase_id, kind, ref, day_key, status, paid, price)
       VALUES (?, ?, 'daily_card', ?, ?, 'pending', 0, ?)`,
      uid,
      purchaseId,
      `${shop.reroll_count}:${idx}:${slot.card_id}`,
      shop.shop_date,
      price,
    );
    purchase = await loadPurchase();
  }
  if (!purchase) return { ok: false, error: "Не удалось начать покупку" };
  if (purchase.kind && purchase.kind !== "daily_card") return { ok: false, error: "purchase_id_conflict" };
  if (purchase.status === "completed") return responseAfterCompleted(purchase);

  // A crashed worker may leave a row in processing. Reclaim it only after a
  // grace period so a live concurrent request is not resumed twice.
  if (purchase.status === "processing") {
    const reclaimed = await run(
      env,
      `UPDATE game_shop_purchases
          SET status = CASE WHEN paid = 1 THEN 'paid' ELSE 'pending' END,
              lease_token = '', updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND purchase_id = ? AND status = 'processing'
          AND updated_at < datetime('now', '-5 minutes')`,
      uid,
      purchaseId,
    );
    if (!reclaimed) return { ok: false, error: "Покупка уже обрабатывается" };
    purchase = await loadPurchase();
    if (!purchase) return { ok: false, error: "Не удалось начать покупку" };
  }

  const leaseToken = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const claimed = await run(
    env,
    `UPDATE game_shop_purchases
        SET status = 'processing', lease_token = ?, lease_generation = lease_generation + 1,
            updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND purchase_id = ? AND status IN ('pending', 'paid')`,
    leaseToken,
    uid,
    purchaseId,
  );
  if (!claimed) {
    const current = await loadPurchase();
    if (current?.status === "completed") return responseAfterCompleted(current);
    return { ok: false, error: "Покупка уже обрабатывается" };
  }

  purchase = await loadPurchase();
  if (!purchase || purchase.status !== "processing") {
    return { ok: false, error: "Покупка уже обрабатывается" };
  }
  const activeLease = {
    sql: "EXISTS (SELECT 1 FROM game_shop_purchases WHERE user_id = ? AND purchase_id = ? AND status = 'processing' AND lease_token = ? AND lease_generation = ?)",
    args: [uid, purchaseId, String(purchase.lease_token || leaseToken), Number(purchase.lease_generation || 0)],
  };
  // The paid marker is written before the grant; later statements must still
  // recognize the same lease after status becomes 'paid'.
  const leaseSql = activeLease.sql.replace("status = 'processing'", "status IN ('processing', 'paid')");

  const alreadyPaid = Number(purchase.paid) === 1;
  const stmts: D1PreparedStatement[] = [];
  if (!alreadyPaid) {
    // The balance guard trigger aborts the whole batch on an overdraw, so the
    // debit, slot claim and grant below are all-or-nothing.
    stmts.push(stmt(
      env,
      `UPDATE player_meta
          SET tugriki = CASE WHEN (tugriki - COALESCE(tugriki_paid, 0)) >= ? THEN tugriki - ? ELSE -1 END,
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND ${leaseSql}`,
      price,
      price,
      uid,
      ...activeLease.args,
    ));
  }
  stmts.push(stmt(
    env,
    `UPDATE game_shop_purchases SET paid = 1, status = 'paid', updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND purchase_id = ? AND ${leaseSql}`,
    uid,
    purchaseId,
    ...activeLease.args,
  ));
  const boughtPath = `$[${idx}].bought`;
  stmts.push(stmt(
    env,
    `UPDATE player_daily_shop
        SET slots = json_set(slots, ?, json('true'))
      WHERE user_id = ? AND shop_date = ?
        AND COALESCE(json_extract(slots, ?), 0) = 0 AND ${leaseSql}`,
    boughtPath,
    uid,
    String(shop.shop_date),
    boughtPath,
    ...activeLease.args,
  ));
  const owned = await getPlayerCards(env, uid);
  const grant = buildGrantCardStep(env, uid, String(slot.card_id), owned, stmts, { sql: leaseSql, args: activeLease.args });
  stmts.push(stmt(
    env,
    `UPDATE game_shop_purchases SET status = 'completed', result_json = ?, lease_token = '', updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND purchase_id = ? AND ${leaseSql}`,
    JSON.stringify(grant),
    uid,
    purchaseId,
    ...activeLease.args,
  ));

  try {
    await batch(env, stmts);
  } catch (e) {
    await run(
      env,
      `UPDATE game_shop_purchases
          SET status = CASE WHEN paid = 1 THEN 'paid' ELSE 'pending' END, lease_token = '', updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND purchase_id = ? AND lease_token = ? AND lease_generation = ?`,
      uid,
      purchaseId,
      activeLease.args[2] as string,
      activeLease.args[3] as number,
    ).catch(() => 0);
    if (String(e).includes("insufficient_tugriki")) return { ok: false, error: `Нужно ${price} Тугриков` };
    console.error("daily shop purchase:", e);
    return { ok: false, error: "Не удалось купить карту" };
  }

  const completed = await loadPurchase();
  if (!completed || completed.status !== "completed") {
    return { ok: false, error: "Покупка уже обрабатывается" };
  }
  await syncCollectionAchievements(env, uid);
  const fresh = await getOrCreateMetaProfile(env, uid);
  return completedPurchase(grant, await getDailyShop(env, uid), await getPlayerCards(env, uid), Number(fresh.tugriki));
}

export async function getPityStates(env: Env, userId: number): Promise<Record<string, AnyObj>> {
  const uid = Number(userId);
  type PityRow = {
    pulls_since_rare: number | null;
    pulls_since_epic: number | null;
    pulls_since_leg: number | null;
    guaranteed_featured: number | null;
  };
  const existingRows = await all<PityRow & { banner_id: string }>(
    env,
    "SELECT banner_id, pulls_since_rare, pulls_since_epic, pulls_since_leg, guaranteed_featured FROM player_gacha_pity WHERE user_id = ?",
    uid,
  );
  const byBanner = new Map(existingRows.map((r) => [String(r.banner_id), r]));
  const missingIds: string[] = [];
  const out: Record<string, AnyObj> = {};
  for (const bid of Object.keys(CASE_BANNERS)) {
    const banner = CASE_BANNERS[bid];
    let row: PityRow | undefined = byBanner.get(bid);
    if (!row) {
      missingIds.push(bid);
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
  if (missingIds.length) {
    const placeholders = missingIds.map(() => "(?, ?)").join(", ");
    const args = missingIds.flatMap((bid) => [uid, bid]);
    await run(env, `INSERT OR IGNORE INTO player_gacha_pity (user_id, banner_id) VALUES ${placeholders}`, ...args);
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

const CASE_RECLAIM_MS = 30_000;

type CasePurchaseRow = PurchaseRow & {
  kind?: string;
  ref?: string;
};

function casePurchaseId(raw: unknown): string {
  const value = String(raw || "").trim().slice(0, 96);
  if (/^[A-Za-z0-9:_-]{8,96}$/.test(value)) return value;
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `case-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

async function loadCasePurchase(env: Env, uid: number, purchaseId: string): Promise<CasePurchaseRow | null> {
  return first<CasePurchaseRow>(
    env,
    "SELECT purchase_id, status, paid, price, result_json, kind, ref, lease_token, lease_generation FROM game_shop_purchases WHERE user_id = ? AND purchase_id = ?",
    uid,
    purchaseId,
  );
}

async function caseResponse(env: Env, uid: number, row: CasePurchaseRow): Promise<AnyObj> {
  const saved = jparse<AnyObj | null>(row.result_json, null);
  if (!saved) return { ok: false, error: "Результат кейса ещё не зафиксирован" };
  const fresh = await getOrCreateMetaProfile(env, uid);
  return {
    ok: true,
    purchase_id: row.purchase_id,
    ...saved,
    pity: await getPityStates(env, uid),
    cards: await getPlayerCards(env, uid),
    tugriki: Number(fresh.tugriki),
    tugriki_paid: Number(fresh.tugriki_paid || 0),
    free_standard_cases: Math.max(0, Math.trunc(Number(((fresh.stats ?? {}) as AnyObj).free_standard_cases ?? 0))),
    free_vip_cases: Math.max(0, Math.trunc(Number(((fresh.stats ?? {}) as AnyObj).free_vip_cases ?? 0))),
  };
}

async function resetCaseClaim(
  env: Env,
  uid: number,
  purchaseId: string,
  leaseToken?: string,
  leaseGeneration?: number,
): Promise<void> {
  await run(
    env,
    `UPDATE game_shop_purchases
        SET status = CASE WHEN paid = 1 THEN 'paid' ELSE 'pending' END,
            lease_token = '', updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND purchase_id = ? AND status = 'processing'
        ${leaseToken === undefined ? "" : "AND lease_token = ? AND lease_generation = ?"}`,
    ...(leaseToken === undefined
      ? [uid, purchaseId]
      : [uid, purchaseId, leaseToken, Number(leaseGeneration || 0)]),
  );
}

/**
 * A case purchase is a two-phase ledger row:
 * pending -> processing -> completed (or pending after a recoverable failure).
 * The debit, pity CAS, card grants and completed result are one D1 batch, so a
 * worker crash before the batch leaves no charge and a crash after it leaves a
 * replayable completed result.
 */
export async function openCaseBanner(
  env: Env,
  userId: number,
  bannerId: string,
  openCount = 1,
  purchaseIdRaw?: unknown,
): Promise<AnyObj> {
  const uid = Number(userId);
  if (!Object.hasOwn(CASE_BANNERS, bannerId)) return { ok: false, error: "Кейс не найден" };
  const banner = CASE_BANNERS[bannerId];
  const pulls = openCount === 5 ? 5 : 1;
  const purchaseId = casePurchaseId(purchaseIdRaw);

  let purchase = await loadCasePurchase(env, uid, purchaseId);
  if (purchase?.kind && purchase.kind !== "case") {
    return { ok: false, error: "purchase_id_conflict", purchase_id: purchaseId };
  }
  if (purchase?.status === "completed") return caseResponse(env, uid, purchase);
  if (purchase?.status === "failed") {
    return { ok: false, error: "Покупка кейса не удалась, начните новую", purchase_id: purchaseId };
  }
  if (purchase?.status === "processing") {
    const reclaimed = await run(
      env,
      `UPDATE game_shop_purchases
          SET status = CASE WHEN paid = 1 THEN 'paid' ELSE 'pending' END,
              lease_token = '', updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND purchase_id = ? AND status = 'processing'
          AND updated_at < datetime('now', '-${Math.ceil(CASE_RECLAIM_MS / 1000)} seconds')`,
      uid,
      purchaseId,
    );
    if (!reclaimed) return { ok: false, error: "Кейс уже открывается", purchase_id: purchaseId };
    purchase = await loadCasePurchase(env, uid, purchaseId);
  }
  if (!purchase) {
    await run(
      env,
      `INSERT OR IGNORE INTO game_shop_purchases
         (user_id, purchase_id, kind, ref, day_key, status, paid, price)
       VALUES (?, ?, 'case', ?, '', 'pending', 0, 0)`,
      uid,
      purchaseId,
      `${bannerId}:${pulls}`,
    );
    purchase = await loadCasePurchase(env, uid, purchaseId);
  }
  if (!purchase) return { ok: false, error: "Не удалось создать покупку кейса", purchase_id: purchaseId };
  if (purchase.kind && purchase.kind !== "case") {
    return { ok: false, error: "purchase_id_conflict", purchase_id: purchaseId };
  }
  if (purchase.status === "completed") return caseResponse(env, uid, purchase);

  const leaseToken = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const claimed = await run(
    env,
    `UPDATE game_shop_purchases
        SET status = 'processing', lease_token = ?, lease_generation = lease_generation + 1,
            updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND purchase_id = ? AND status = 'pending'`,
    leaseToken,
    uid,
    purchaseId,
  );
  if (!claimed) {
    const current = await loadCasePurchase(env, uid, purchaseId);
    if (current?.status === "completed") return caseResponse(env, uid, current);
    return { ok: false, error: "Кейс уже открывается", purchase_id: purchaseId };
  }
  const claimedRow = await loadCasePurchase(env, uid, purchaseId);
  if (!claimedRow || claimedRow.status !== "processing") {
    return { ok: false, error: "Кейс уже открывается", purchase_id: purchaseId };
  }
  const activeLease = {
    sql: "EXISTS (SELECT 1 FROM game_shop_purchases WHERE user_id = ? AND purchase_id = ? AND status = 'processing' AND lease_token = ? AND lease_generation = ?)",
    args: [uid, purchaseId, String(claimedRow.lease_token || leaseToken), Number(claimedRow.lease_generation || 0)],
  };

  const overallOdds = (banner.odds ?? {}) as Record<string, number>;
  const softPity = Number(banner.leg_soft_pity);
  const hardPity = Number(banner.leg_hard_pity || banner.pity_leg);
  const cardsPerCase = Math.trunc(Number(banner.cards_count ?? 3));
  const rateUp = new Set<string>(Array.isArray(banner.rate_up_cards) ? banner.rate_up_cards.map(String) : []);
  const rank: Record<string, number> = { common: 0, rare: 1, epic: 2, legendary: 3 };
  const allIds = Object.keys(CARDS);
  const price = Math.trunc(Number(banner.price)) || 0;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const stats = (prof.stats ?? {}) as AnyObj;
    const freeKey = bannerId === "standard"
      ? "free_standard_cases"
      : bannerId === "vip" ? "free_vip_cases" : "";
    const freeBefore = freeKey
      ? Math.max(0, Math.trunc(Number(stats[freeKey] ?? 0)))
      : 0;
    const paidPulls = pulls - Math.min(pulls, freeBefore);
    const bundleDiscount = pulls === 5 && paidPulls === 5 && (bannerId === "vip" || bannerId === "elite") ? 0.9 : 1;
    const totalCost = Math.round(price * paidPulls * bundleDiscount);
    const isPaidBanner = String(banner.currency || "") === "paid";
    const earned = Number(prof.tugriki) - Number(prof.tugriki_paid ?? 0);
    const paidBal = Number(prof.tugriki_paid ?? 0);
    if (isPaidBanner ? paidBal < totalCost : earned < totalCost) {
      await resetCaseClaim(env, uid, purchaseId, activeLease.args[2] as string, activeLease.args[3] as number);
      return {
        ok: false,
        error: isPaidBanner ? `Не хватает ${totalCost} 💠 ЗТ (Звёздных Тугриков)` : `Не хватает ${totalCost} заработанных Тугриков`,
        purchase_id: purchaseId,
      };
    }

    const [pityMap, owned] = await Promise.all([
      getPityStates(env, uid),
      getPlayerCards(env, uid),
    ]);
    const prevPity = Object.hasOwn(pityMap, bannerId) ? pityMap[bannerId] : {};
    const pity: AnyObj = {
      pulls_since_rare: Math.max(0, Math.trunc(Number(prevPity.pulls_since_rare ?? 0))),
      pulls_since_epic: Math.max(0, Math.trunc(Number(prevPity.pulls_since_epic ?? 0))),
      pulls_since_leg: Math.max(0, Math.trunc(Number(prevPity.pulls_since_leg ?? 0))),
      guaranteed_featured: Boolean(prevPity.guaranteed_featured),
    };
    const expected = { ...pity };
    let highestRarity = "common";
    const rewards: AnyObj[] = [];
    const grantStmts: D1PreparedStatement[] = [];
    const localOwned: Record<string, number> = { ...owned };

    for (let pIdx = 0; pIdx < pulls; pIdx += 1) {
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
      const epicPity = Number(banner.epic_pity) || 0;
      const rarePity = Number(banner.rare_pity) || 0;
      if (pity.pulls_since_leg >= hardPity && !rolled.includes("legendary")) {
        rolled[0] = "legendary";
      } else if (epicPity > 0 && pity.pulls_since_epic >= epicPity && !rolled.some((r) => r === "epic" || r === "legendary")) {
        rolled[0] = "epic";
      } else if (rarePity > 0 && pity.pulls_since_rare >= rarePity && !rolled.some((r) => r === "rare" || r === "epic" || r === "legendary")) {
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
          pool = pool.flatMap((id) => (rateUp.has(id) ? [id, id, id] : [id]));
        }
        rewards.push(buildGrantCardStep(env, uid, pool[randInt(pool.length)], localOwned, grantStmts, activeLease, isPaidBanner));
      }
    }

    const usedFree = Math.min(pulls, freeBefore);
    const stmts: D1PreparedStatement[] = [];
    if (usedFree > 0 && freeKey) {
      stmts.push(stmt(
        env,
        `UPDATE player_meta
            SET tugriki = CASE WHEN COALESCE(json_extract(stats, '$.${freeKey}'), 0) >= ? THEN tugriki ELSE -1 END,
                stats = json_set(COALESCE(stats, '{}'), '$.${freeKey}',
                  CAST(COALESCE(json_extract(stats, '$.${freeKey}'), 0) - ? AS INTEGER)),
                updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ? AND ${activeLease.sql}`,
        usedFree,
        usedFree,
        uid,
        ...activeLease.args,
      ));
    }
    if (totalCost > 0) {
      stmts.push(isPaidBanner
        ? stmt(
            env,
            `UPDATE player_meta
                SET tugriki = CASE WHEN COALESCE(tugriki_paid, 0) >= ? AND tugriki >= ? THEN tugriki - ? ELSE -1 END,
                    tugriki_paid = CASE WHEN COALESCE(tugriki_paid, 0) >= ? AND tugriki >= ? THEN tugriki_paid - ? ELSE -1 END,
                    updated_at = CURRENT_TIMESTAMP
              WHERE user_id = ? AND ${activeLease.sql}`,
            totalCost,
            totalCost,
            totalCost,
            totalCost,
            totalCost,
            totalCost,
            uid,
            ...activeLease.args,
          )
        : stmt(
            env,
            `UPDATE player_meta
                SET tugriki = CASE WHEN (tugriki - COALESCE(tugriki_paid, 0)) >= ? THEN tugriki - ? ELSE -1 END,
                    updated_at = CURRENT_TIMESTAMP
              WHERE user_id = ? AND ${activeLease.sql}`,
            totalCost,
            totalCost,
            uid,
            ...activeLease.args,
          ));
    }
    stmts.push(stmt(
      env,
      `UPDATE player_gacha_pity
          SET pulls_since_rare = ?, pulls_since_epic = ?, pulls_since_leg = ?, guaranteed_featured = ?
        WHERE user_id = ? AND banner_id = ?
          AND COALESCE(pulls_since_rare, 0) = ? AND COALESCE(pulls_since_epic, 0) = ?
          AND COALESCE(pulls_since_leg, 0) = ? AND COALESCE(guaranteed_featured, 0) = ?
          AND ${activeLease.sql}`,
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
      ...activeLease.args,
    ));
    stmts.push(...grantStmts);
    stmts.push(stmt(
      env,
      `UPDATE player_meta
          SET stats = json_set(COALESCE(stats, '{}'), '$.cases_opened',
                CAST(COALESCE(json_extract(stats, '$.cases_opened'), 0) + ? AS INTEGER)),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND ${activeLease.sql}`,
      pulls,
      uid,
      ...activeLease.args,
    ));
    const saved = {
      banner_id: bannerId,
      count: pulls,
      used_free: usedFree > 0,
      highest_rarity: highestRarity,
      rewards,
      price: totalCost,
    };
    stmts.push(stmt(
      env,
      `UPDATE game_shop_purchases
          SET status = 'completed', paid = 1, price = ?, result_json = ?,
              lease_token = '', updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND purchase_id = ? AND status = 'processing' AND ${activeLease.sql}`,
      totalCost,
      JSON.stringify(saved),
      uid,
      purchaseId,
      ...activeLease.args,
    ));

    try {
      await batch(env, stmts);
    } catch (e) {
      const current = await loadCasePurchase(env, uid, purchaseId);
      if (current?.status === "completed") return caseResponse(env, uid, current);
      await resetCaseClaim(env, uid, purchaseId, activeLease.args[2] as string, activeLease.args[3] as number);
      if (String(e).includes("insufficient_tugriki")) {
        return { ok: false, error: `Не хватает ${totalCost} Тугриков`, purchase_id: purchaseId };
      }
      console.error("case purchase:", e);
      return { ok: false, error: "Не удалось открыть кейс, попробуйте ещё раз", purchase_id: purchaseId };
    }

    const done = await loadCasePurchase(env, uid, purchaseId);
    if (!done || done.status !== "completed") {
      return { ok: false, error: "Кейс уже открывается", purchase_id: purchaseId };
    }
    await syncAchievementMetrics(env, uid, { cases_opened: pulls });
    await syncCollectionAchievements(env, uid);
    await syncDailyQuests(env, uid, { cases: pulls });
    await syncWeeklyQuests(env, uid, { cases: pulls });
    await addSeasonPassXp(env, uid, 15 * pulls).catch(() => undefined);
    return caseResponse(env, uid, done);
  }
  return { ok: false, error: "Не удалось открыть кейс, попробуйте ещё раз", purchase_id: purchaseId };
}
