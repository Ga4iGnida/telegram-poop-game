import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";
import { handleCosmeticAction, getOrCreateMetaProfile } from "../src/db/meta";
import { deliverPaymentOrder, createPaymentOrder } from "../src/db/payments";
import { createTestEnv } from "./helpers/d1";

describe("GDD v1.0 Phase 6: Secret Bosses, Hardmode +1..+5 & Spendable Stars", () => {
  it("defines 6 unique secret bosses mapped 1-to-1 to all 6 heroes with secrecy rules", () => {
    const cfg = baseGameConfig() as any;
    const list = cfg.secret_bosses as Array<Record<string, any>>;
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBe(6);
    const heroes = new Set(list.map((b) => b.hero_id));
    expect(heroes).toEqual(new Set(["tanya", "liza", "rita", "jenya", "artem", "ruslan"]));

    const ritaSecret = list.find((b) => b.id === "secret_dva_skripacha");
    expect(ritaSecret).toBeTruthy();
    expect(JSON.stringify(ritaSecret)).not.toMatch(/развод.*Кирилл|Артём.*вы|групп/i);

    const artemSecret = list.find((b) => b.id === "secret_vova_povar");
    expect(artemSecret).toBeTruthy();
    expect(JSON.stringify(artemSecret)).not.toMatch(/Тас/i);
  });

  it("defines 5 curated Hardmode +1..+5 tiers with strictly increasing scaling", () => {
    const cfg = baseGameConfig() as any;
    const hm = (cfg.hardmode?.tiers || []).slice(1) as Array<Record<string, any>>;
    expect(Array.isArray(hm)).toBe(true);
    expect(hm.length).toBe(5);
    for (let i = 0; i < hm.length; i++) {
      expect(hm[i].tier).toBe(i + 1);
      expect(hm[i].ap).toBe(2);
      if (i > 0) {
        expect(hm[i].hp_mult).toBeGreaterThan(hm[i - 1].hp_mult);
        expect(hm[i].dmg_mult).toBeGreaterThan(hm[i - 1].dmg_mult);
        expect(hm[i].score_mult).toBeGreaterThan(hm[i - 1].score_mult);
      }
    }
  });

  it("allows spending tugriki_paid (Telegram Stars currency) on premium cosmetics", async () => {
    const env = createTestEnv();
    const uid = 777;
    await getOrCreateMetaProfile(env, uid);
    const created = await createPaymentOrder(env, uid, "zt_800", 90);
    expect(created.id).toBeTruthy();
    const delivered = await deliverPaymentOrder(env, {
      orderId: created.id,
      userId: uid,
      chargeId: "chg_1",
      amount: 90,
      currency: "XTR",
    });
    expect(delivered.ok).toBe(true);

    const cfg = baseGameConfig() as any;
    // Only premium (paid_only) cosmetics are the Stars-currency sink; regular
    // cosmetics stay earned-currency-only so a refund cannot leave entitlements.
    const buyable = (cfg.meta_config?.cosmetics?.frames || []).find(
      (f: any) => Number(f.price) > 0 && !f.event_top && (f.premium || f.paid_only),
    );
    expect(buyable).toBeTruthy();
    const regular = (cfg.meta_config?.cosmetics?.frames || []).find(
      (f: any) => Number(f.price) > 0 && !f.event_top && !f.premium && !f.paid_only,
    );
    expect(regular).toBeTruthy();
    const blocked = await handleCosmeticAction(env, uid, "frames", regular.id);
    expect(blocked.ok).toBe(false);

    const res = await handleCosmeticAction(env, uid, "frames", buyable.id);
    expect(res.ok).toBe(true);
    const after = await getOrCreateMetaProfile(env, uid);
    expect(after.tugriki).toBe(800 - Number(buyable.price));
    expect(after.tugriki_paid).toBe(800 - Number(buyable.price));
  });
});
