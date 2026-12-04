import { afterEach, describe, expect, it, vi } from "vitest";
import { baseGameConfig } from "../src/game/config";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";
import {
  buyDailyShopSlot,
  getDailyShop,
  getPityStates,
  getPlayerCards,
  openCaseBanner,
  rerollDailyShop,
} from "../src/db/shop";

const UID = 101;
const META = baseGameConfig().meta_config;
const CARDS = baseGameConfig().cards as Record<string, any>;
const BANNERS = META.case_banners as Record<string, any>;
const SHOP_PRICES = META.daily_shop_prices as Record<string, number>;

function setMeta(env: TestEnv, uid: number, tugriki: number, stats: Record<string, unknown> = {}): void {
  env.__db
    .prepare(
      `INSERT INTO player_meta (user_id, tugriki, stats) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET tugriki = excluded.tugriki, stats = excluded.stats`,
    )
    .run(uid, tugriki, JSON.stringify(stats));
}

function balance(env: TestEnv, uid: number): number {
  return Number(queryTestDb<{ tugriki: number }>(env, "SELECT tugriki FROM player_meta WHERE user_id = ?", uid)[0]?.tugriki ?? 0);
}

function metaStats(env: TestEnv, uid: number): Record<string, any> {
  const row = queryTestDb<{ stats: string }>(env, "SELECT stats FROM player_meta WHERE user_id = ?", uid)[0];
  return row ? JSON.parse(row.stats) : {};
}

function cardCount(env: TestEnv, uid: number): number {
  return Number(queryTestDb<{ c: number }>(env, "SELECT COUNT(*) AS c FROM player_cards WHERE user_id = ?", uid)[0]?.c ?? 0);
}

const starterIds = Object.keys(CARDS).filter((id) => CARDS[id].starter);
const legendaryIds = Object.keys(CARDS).filter((id) => CARDS[id].rarity === "legendary");

describe("player cards", () => {
  it("seeds exactly the starter cards when the player owns none", async () => {
    const env = createTestEnv();
    const owned = await getPlayerCards(env, UID);

    expect(starterIds).toHaveLength(7);
    expect(Object.keys(owned).sort()).toEqual([...starterIds].sort());
    expect(Object.values(owned)).toEqual(starterIds.map(() => 1));
    expect(cardCount(env, UID)).toBe(7);

    const again = await getPlayerCards(env, UID);
    expect(again).toEqual(owned);
    expect(cardCount(env, UID)).toBe(7);
  });

  it("does not replace an existing collection with starters", async () => {
    const env = createTestEnv();
    env.__db
      .prepare("INSERT INTO player_cards (user_id, card_id, level) VALUES (?, ?, ?)")
      .run(UID, "leg_biysk_queen", 4);

    const owned = await getPlayerCards(env, UID);
    expect(owned).toEqual({ leg_biysk_queen: 4 });
    expect(cardCount(env, UID)).toBe(1);
  });
});

describe("daily shop", () => {
  it("generates six slots with configured prices and a single 20% discount", async () => {
    const env = createTestEnv();
    const shop = await getDailyShop(env, UID);
    const expectedDay = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

    expect(shop.shop_date).toBe(expectedDay);
    expect(shop.reroll_count).toBe(0);
    expect(shop.reroll_cost).toBe(50);
    expect(shop.slots).toHaveLength(6);
    expect(new Set(shop.slots.map((s: any) => s.card_id)).size).toBe(6);
    expect(shop.slots.slice(0, 5).map((s: any) => s.rarity)).toEqual(["common", "common", "rare", "rare", "epic"]);
    expect(["epic", "rare", "legendary"]).toContain(shop.slots[5].rarity);

    for (const slot of shop.slots as any[]) {
      expect(slot.bought).toBe(false);
      expect(slot.base_price).toBe(SHOP_PRICES[slot.rarity]);
      expect(slot.price).toBe(Math.round((slot.base_price * (100 - slot.discount_pct)) / 100));
      expect(CARDS[slot.card_id]).toBeTruthy();
      expect(CARDS[slot.card_id].rarity).toBe(slot.rarity);
    }
    expect((shop.slots as any[]).filter((s) => s.discount_pct === 20)).toHaveLength(1);
    expect((shop.slots as any[]).filter((s) => s.discount_pct === 0)).toHaveLength(5);
  });

  it("is stable for the same UTC+7 day", async () => {
    const env = createTestEnv();
    const first = await getDailyShop(env, UID);
    const second = await getDailyShop(env, UID);
    expect(second.slots).toEqual(first.slots);
    expect(second.reroll_cost).toBe(50);
  });

  it("rerolls for the configured escalating cost", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 1000);
    await getDailyShop(env, UID);

    const res = await rerollDailyShop(env, UID);
    expect(res.ok).toBe(true);
    expect(res.tugriki).toBe(950);
    expect(res.shop.reroll_count).toBe(1);
    expect(res.shop.reroll_cost).toBe(100);
    expect(res.shop.slots).toHaveLength(6);
    expect(balance(env, UID)).toBe(950);
  });

  it("rejects a reroll the player cannot afford", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 10);

    const res = await rerollDailyShop(env, UID);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("50");
    expect(balance(env, UID)).toBe(10);
  });

  it("charges every reroll at its own escalating price", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 1000);
    await getDailyShop(env, UID);

    const first = await rerollDailyShop(env, UID);
    const second = await rerollDailyShop(env, UID);
    expect(first.tugriki).toBe(950);
    expect(second.tugriki).toBe(850);
    expect(second.shop.reroll_count).toBe(2);
    expect(second.shop.reroll_cost).toBe(200);
    expect(balance(env, UID)).toBe(850);
  });

  it("buys a slot once, persists bought and grants the card", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 5000);
    const shop = await getDailyShop(env, UID);
    const slot = shop.slots[2];
    const before = (await getPlayerCards(env, UID))[slot.card_id] ?? 0;

    const res = await buyDailyShopSlot(env, UID, 2);
    expect(res.ok).toBe(true);
    expect(res.grant.card_id).toBe(slot.card_id);
    expect(res.tugriki).toBe(5000 - slot.price);
    expect(balance(env, UID)).toBe(5000 - slot.price);

    const after = await getPlayerCards(env, UID);
    expect(after[slot.card_id]).toBe(before + 1);

    const reread = await getDailyShop(env, UID);
    expect((reread.slots as any[])[2].bought).toBe(true);
    expect((reread.slots as any[]).filter((s) => s.bought)).toHaveLength(1);

    const stored = queryTestDb<{ slots: string }>(
      env,
      "SELECT slots FROM player_daily_shop WHERE user_id = ? AND shop_date = ?",
      UID,
      shop.shop_date,
    )[0];
    expect(JSON.parse(stored.slots)[2].bought).toBe(true);
  });

  it("does not grant or charge a slot twice", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 5000);
    const shop = await getDailyShop(env, UID);
    const price = shop.slots[0].price;

    expect((await buyDailyShopSlot(env, UID, 0)).ok).toBe(true);
    const cardsAfterFirst = cardCount(env, UID);

    const again = await buyDailyShopSlot(env, UID, 0);
    expect(again.ok).toBe(false);
    expect(again.error).toContain("уже куплена");
    expect(balance(env, UID)).toBe(5000 - price);
    expect(cardCount(env, UID)).toBe(cardsAfterFirst);
  });

  it("rejects buying with insufficient tugriki and grants nothing", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 0);
    const shop = await getDailyShop(env, UID);
    const price = shop.slots[0].price;

    const res = await buyDailyShopSlot(env, UID, 0);
    expect(res.ok).toBe(false);
    expect(res.error).toContain(String(price));
    expect(balance(env, UID)).toBe(0);
    expect(cardCount(env, UID)).toBe(7);
  });

  it("rejects an out-of-range slot", async () => {
    const env = createTestEnv();
    const res = await buyDailyShopSlot(env, UID, 99);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Слот не найден");
  });
});

describe("gacha pity", () => {
  it("initialises pity rows for every banner", async () => {
    const env = createTestEnv();
    const pity = await getPityStates(env, UID);
    expect(Object.keys(pity).sort()).toEqual(Object.keys(BANNERS).sort());
    for (const bid of Object.keys(BANNERS)) {
      expect(pity[bid].pulls_since_rare).toBe(0);
      expect(pity[bid].pulls_since_epic).toBe(0);
      expect(pity[bid].pulls_since_leg).toBe(0);
      expect(pity[bid].leg_hard_pity).toBe(BANNERS[bid].leg_hard_pity);
      expect(pity[bid].guaranteed_featured).toBe(false);
    }
    expect(pity.standard.leg_hard_pity).toBe(25);
  });

  it("forces a legendary at hard pity and resets the counter", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 1000);
    await getPityStates(env, UID);
    env.__db
      .prepare("UPDATE player_gacha_pity SET pulls_since_leg = 24 WHERE user_id = ? AND banner_id = 'standard'")
      .run(UID);

    const res = await openCaseBanner(env, UID, "standard");
    expect(res.ok).toBe(true);
    expect(res.used_free).toBe(false);
    expect(res.highest_rarity).toBe("legendary");
    expect(res.rewards).toHaveLength(3);
    expect((res.rewards as any[]).some((r) => r.rarity === "legendary")).toBe(true);
    expect(res.pity.standard.pulls_since_leg).toBe(0);
    expect(res.pity.standard.pulls_since_epic).toBe(0);
    expect(res.pity.standard.pulls_since_rare).toBe(0);
    expect(res.tugriki).toBe(1000 - BANNERS.standard.price);

    const row = queryTestDb<{ pulls_since_leg: number }>(
      env,
      "SELECT pulls_since_leg FROM player_gacha_pity WHERE user_id = ? AND banner_id = 'standard'",
      UID,
    )[0];
    expect(Number(row.pulls_since_leg)).toBe(0);
  });

  it("forces at least a rare at rare pity", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 1000);
    await getPityStates(env, UID);
    env.__db
      .prepare("UPDATE player_gacha_pity SET pulls_since_rare = 2 WHERE user_id = ? AND banner_id = 'standard'")
      .run(UID);

    const res = await openCaseBanner(env, UID, "standard");
    expect(res.ok).toBe(true);
    expect(res.highest_rarity).not.toBe("common");
    expect((res.rewards as any[]).some((r) => ["rare", "epic", "legendary"].includes(r.rarity))).toBe(true);
  });
});

describe("case banners", () => {
  it("consumes a free standard case without charging tugriki", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 500, { free_standard_cases: 1 });

    const res = await openCaseBanner(env, UID, "standard");
    expect(res.ok).toBe(true);
    expect(res.used_free).toBe(true);
    expect(res.tugriki).toBe(500);
    expect(res.free_standard_cases).toBe(0);
    expect(res.rewards).toHaveLength(3);
    expect(balance(env, UID)).toBe(500);

    const stats = metaStats(env, UID);
    expect(stats.free_standard_cases).toBe(0);
    expect(stats.cases_opened).toBe(1);
  });

  it("charges the banner price when no free case is left", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 1000, { free_standard_cases: 0 });

    const res = await openCaseBanner(env, UID, "standard");
    expect(res.ok).toBe(true);
    expect(res.used_free).toBe(false);
    expect(res.tugriki).toBe(1000 - BANNERS.standard.price);
    expect(balance(env, UID)).toBe(1000 - BANNERS.standard.price);
    expect(metaStats(env, UID).cases_opened).toBe(1);
  });

  it("rejects an unaffordable case without granting cards", async () => {
    const env = createTestEnv();
    setMeta(env, UID, BANNERS.standard.price - 1);

    const res = await openCaseBanner(env, UID, "standard");
    expect(res.ok).toBe(false);
    expect(res.error).toContain(String(BANNERS.standard.price));
    expect(balance(env, UID)).toBe(BANNERS.standard.price - 1);
    expect(cardCount(env, UID)).toBe(0);
  });

  it("rejects an unknown banner", async () => {
    const env = createTestEnv();
    const res = await openCaseBanner(env, UID, "nope");
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Кейс не найден");
  });

  it("rejects prototype keys as banner ids without polluting Object.prototype", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 5000);

    for (const bid of ["__proto__", "constructor", "toString"]) {
      const res = await openCaseBanner(env, UID, bid);
      expect(res.ok, bid).toBe(false);
      expect(res.error, bid).toBe("Кейс не найден");
    }

    expect((Object.prototype as any).pulls_since_leg).toBeUndefined();
    expect((Object.prototype as any).pulls_since_rare).toBeUndefined();
    expect((Object.prototype as any).pulls_since_epic).toBeUndefined();
    expect(cardCount(env, UID)).toBe(0);
    expect(balance(env, UID)).toBe(5000);
  });

  it("refunds tugriki for max-level duplicates", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 1000);
    const insert = env.__db.prepare("INSERT INTO player_cards (user_id, card_id, level) VALUES (?, ?, 10)");
    for (const cid of legendaryIds) insert.run(UID, cid);
    env.__db
      .prepare("INSERT INTO player_gacha_pity (user_id, banner_id, pulls_since_leg) VALUES (?, 'elite', 9)")
      .run(UID);

    const res = await openCaseBanner(env, UID, "elite");
    expect(res.ok).toBe(true);
    expect(res.highest_rarity).toBe("legendary");
    const duplicates = (res.rewards as any[]).filter((r) => r.status === "duplicate_max");
    expect(duplicates.length).toBeGreaterThan(0);
    expect(duplicates.every((r) => r.level === META.max_card_level)).toBe(true);

    const refund = (res.rewards as any[]).reduce((sum, r) => sum + Number(r.tugriki || 0), 0);
    expect(refund).toBeGreaterThanOrEqual(250);
    expect(res.tugriki).toBe(1000 - BANNERS.elite.price + refund);
    expect(balance(env, UID)).toBe(1000 - BANNERS.elite.price + refund);
  });

  it("guarantees the featured legendary after a lost 50/50 on the event banner", async () => {
    const env = createTestEnv();
    setMeta(env, UID, 1000);
    const event = BANNERS.event_banner;
    env.__db
      .prepare(
        `INSERT INTO player_gacha_pity (user_id, banner_id, pulls_since_leg, guaranteed_featured)
         VALUES (?, 'event_banner', ?, 1)`,
      )
      .run(UID, event.leg_hard_pity - 1);

    // All rolls become legendary (< leg_prob) and win the 50/50 (< 0.5), so every reward must be featured.
    vi.stubGlobal("crypto", {
      getRandomValues: (arr: Uint32Array) => {
        arr[0] = 0;
        return arr;
      },
    });
    const res = await openCaseBanner(env, UID, "event_banner");

    expect(res.ok).toBe(true);
    const featured = new Set(event.rate_up_cards as string[]);
    const legendary = (res.rewards as any[]).filter((r) => r.rarity === "legendary");
    expect(legendary).toHaveLength(3);
    expect(legendary.every((r) => featured.has(r.card_id))).toBe(true);
    expect(res.pity.event_banner.guaranteed_featured).toBe(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens 5 cases in a single multi-pull", async () => {
    const env = createTestEnv();
    setMeta(env, 405, 1000);
    const res = await openCaseBanner(env, 405, "standard", 5);
    expect(res.ok).toBe(true);
    expect(res.count).toBe(5);
    expect(res.rewards.length).toBe(15);
    expect(res.tugriki).toBe(400);
  });
});
