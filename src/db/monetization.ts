import type { Env } from "../env";
import type { AnyObj } from "../types";
import {
  DAILY_STREAK_REWARDS,
  REFERRAL_REWARDS,
  SEASON_ID,
  SEASON_MAX_TIER,
  SEASON_PASS_TIERS,
  SEASON_XP_PER_TIER,
  VIP_DAILY_BP_XP,
  VIP_DAILY_TUGRIKI,
  getMonetizationCatalog,
  type PaymentProduct,
  type RewardBundle,
} from "../payments/catalog";
import { batch, first, jparse, run, stmt } from "./client";
import { getOrCreateMetaProfile } from "./meta";

interface MonetizationRow {
  user_id: number;
  vip_until: string | null;
  bp_season: string;
  bp_xp: number;
  bp_premium: number;
  bp_claimed_free: string;
  bp_claimed_prem: string;
  streak_count: number;
  streak_last_day: string;
  vip_last_claim_day: string;
  vip_last_reroll_day: string;
  bought_once: string;
  ref_code: string;
  referred_by: number | null;
  ref_milestones: string;
}

function dayKeyUtc7(ts = Date.now()): string {
  return new Date(ts + 7 * 3600_000).toISOString().slice(0, 10);
}

function yesterdayKeyUtc7(): string {
  return dayKeyUtc7(Date.now() - 86_400_000);
}

function defaultRefCode(uid: number): string {
  return `TANYA${Math.abs(Math.trunc(uid)).toString(36).toUpperCase()}`;
}

function isVipActiveAt(vipUntil: string | null | undefined, nowMs = Date.now()): { active: boolean; daysLeft: number; until: string | null } {
  if (!vipUntil) return { active: false, daysLeft: 0, until: null };
  const ms = Date.parse(vipUntil);
  if (!Number.isFinite(ms) || ms <= nowMs) return { active: false, daysLeft: 0, until: null };
  const daysLeft = Math.max(1, Math.ceil((ms - nowMs) / 86_400_000));
  return { active: true, daysLeft, until: new Date(ms).toISOString() };
}

async function ensureMonetizationRow(env: Env, userId: number): Promise<MonetizationRow | null> {
  const uid = Math.trunc(Number(userId));
  if (!uid) return null;
  try {
    let row = await first<MonetizationRow>(
      env,
      `SELECT user_id, vip_until, bp_season, bp_xp, bp_premium, bp_claimed_free, bp_claimed_prem,
              streak_count, streak_last_day, vip_last_claim_day, vip_last_reroll_day,
              bought_once, ref_code, referred_by, ref_milestones
         FROM player_monetization WHERE user_id = ?`,
      uid,
    );
    if (!row) {
      const code = defaultRefCode(uid);
      await run(
        env,
        `INSERT OR IGNORE INTO player_monetization (user_id, bp_season, ref_code) VALUES (?, ?, ?)`,
        uid,
        SEASON_ID,
        code,
      );
      row = await first<MonetizationRow>(
        env,
        `SELECT user_id, vip_until, bp_season, bp_xp, bp_premium, bp_claimed_free, bp_claimed_prem,
                streak_count, streak_last_day, vip_last_claim_day, vip_last_reroll_day,
                bought_once, ref_code, referred_by, ref_milestones
           FROM player_monetization WHERE user_id = ?`,
        uid,
      );
    }
    if (row && row.bp_season !== SEASON_ID) {
      await run(
        env,
        `UPDATE player_monetization
            SET bp_season = ?, bp_xp = 0, bp_premium = 0, bp_claimed_free = '[]', bp_claimed_prem = '[]', updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ?`,
        SEASON_ID,
        uid,
      );
      row.bp_season = SEASON_ID;
      row.bp_xp = 0;
      row.bp_premium = 0;
      row.bp_claimed_free = "[]";
      row.bp_claimed_prem = "[]";
    }
    if (row && !row.ref_code) {
      const code = defaultRefCode(uid);
      await run(env, "UPDATE player_monetization SET ref_code = ? WHERE user_id = ?", code, uid);
      row.ref_code = code;
    }
    return row;
  } catch {
    // Gracefully survive if migration 0028 has not been applied yet on a test/dev DB.
    return null;
  }
}

async function grantRewardBundle(env: Env, userId: number, rw: RewardBundle): Promise<RewardBundle> {
  const uid = Math.trunc(Number(userId));
  const granted: RewardBundle = {};
  const prof = await getOrCreateMetaProfile(env, uid);
  const tug = Math.max(0, Math.trunc(Number(rw.tugriki || 0)));
  const tugPaid = Math.max(0, Math.trunc(Number(rw.tugriki_paid || 0)));
  const freeCases = Math.max(0, Math.trunc(Number(rw.free_cases || 0)));
  const freeVipCases = Math.max(0, Math.trunc(Number(rw.free_vip_cases || 0)));
  const bpXp = Math.max(0, Math.trunc(Number(rw.bp_xp || 0)));
  const cosmetic = rw.cosmetic ? String(rw.cosmetic) : "";

  const ownedCos = Array.isArray(prof.owned_cosmetics) ? [...prof.owned_cosmetics] : [];
  let cosRefund = 0;
  if (cosmetic) {
    if (!ownedCos.includes(cosmetic)) {
      ownedCos.push(cosmetic);
      granted.cosmetic = cosmetic;
    } else {
      cosRefund = 250;
    }
  }
  const totalTug = tug + tugPaid + cosRefund;
  if (tug + cosRefund > 0) granted.tugriki = tug + cosRefund;
  if (tugPaid > 0) granted.tugriki_paid = tugPaid;
  if (freeCases > 0) granted.free_cases = freeCases;
  if (freeVipCases > 0) granted.free_vip_cases = freeVipCases;
  if (bpXp > 0) granted.bp_xp = bpXp;

  const stmts: D1PreparedStatement[] = [];
  if (totalTug > 0 || tugPaid > 0 || freeCases > 0 || freeVipCases > 0 || granted.cosmetic) {
    stmts.push(stmt(
      env,
      `UPDATE player_meta
          SET tugriki = MAX(0, tugriki + ?),
              tugriki_paid = MAX(0, COALESCE(tugriki_paid, 0) + ?),
              owned_cosmetics = ?,
              stats = json_set(
                COALESCE(stats, '{}'),
                '$.free_standard_cases',
                CAST(COALESCE(json_extract(stats, '$.free_standard_cases'), 0) + ? AS INTEGER),
                '$.free_vip_cases',
                CAST(COALESCE(json_extract(stats, '$.free_vip_cases'), 0) + ? AS INTEGER)
              ),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      totalTug,
      tugPaid,
      JSON.stringify(ownedCos),
      freeCases,
      freeVipCases,
      uid,
    ));
  }
  if (bpXp > 0) {
    const cap = SEASON_MAX_TIER * SEASON_XP_PER_TIER;
    stmts.push(stmt(
      env,
      `UPDATE player_monetization
          SET bp_xp = MIN(?, bp_xp + ?), updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      cap,
      bpXp,
      uid,
    ));
  }
  if (stmts.length) await batch(env, stmts);
  return granted;
}

export async function addSeasonPassXp(env: Env, userId: number, xpGain: number): Promise<void> {
  const gain = Math.max(0, Math.trunc(Number(xpGain || 0)));
  if (gain <= 0) return;
  const row = await ensureMonetizationRow(env, userId);
  if (!row) return;
  const cap = SEASON_MAX_TIER * SEASON_XP_PER_TIER;
  await run(
    env,
    "UPDATE player_monetization SET bp_xp = MIN(?, bp_xp + ?), updated_at = CURRENT_TIMESTAMP WHERE user_id = ?",
    cap,
    gain,
    Math.trunc(Number(userId)),
  );
}

export async function grantPurchaseEntitlements(env: Env, userId: number, product: PaymentProduct): Promise<void> {
  const uid = Math.trunc(Number(userId));
  if (product.freeStandardCases || product.freeVipCases) {
    await grantRewardBundle(env, uid, {
      free_cases: product.freeStandardCases || 0,
      free_vip_cases: product.freeVipCases || 0,
    });
  }
  if (product.cosmeticGrant && product.cosmeticGrant.id) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const owned = Array.isArray(prof.owned_cosmetics) ? [...prof.owned_cosmetics] : [];
    const cid = product.cosmeticGrant.id;
    const slotPath = "$." + JSON.stringify(product.cosmeticGrant.slot);
    if (!owned.includes(cid)) owned.push(cid);
    await run(
      env,
      `UPDATE player_meta
          SET owned_cosmetics = ?,
              selected_cosmetics = json_set(COALESCE(selected_cosmetics, '{}'), ?, ?),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      JSON.stringify(owned),
      slotPath,
      cid,
      uid,
    );
  }
  if (!product.vipDays && !product.seasonPremium && !product.oneTime) return;
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return;

  let nextVipUntil = row.vip_until;
  if (product.vipDays && product.vipDays > 0) {
    const curMs = row.vip_until ? Date.parse(row.vip_until) : 0;
    const baseMs = Number.isFinite(curMs) && curMs > Date.now() ? curMs : Date.now();
    const maxMs = Date.now() + 180 * 86_400_000;
    nextVipUntil = new Date(Math.min(maxMs, baseMs + product.vipDays * 86_400_000)).toISOString();
  }
  const nextPrem = product.seasonPremium === SEASON_ID ? 1 : Number(row.bp_premium || 0);
  const boughtOnce = new Set<string>(jparse<string[]>(row.bought_once, []));
  if (product.oneTime) boughtOnce.add(product.sku);

  await run(
    env,
    `UPDATE player_monetization
        SET vip_until = ?, bp_premium = ?, bought_once = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?`,
    nextVipUntil,
    nextPrem,
    JSON.stringify([...boughtOnce]),
    uid,
  );
}

export async function revokePurchaseEntitlements(env: Env, userId: number, product: PaymentProduct): Promise<void> {
  const uid = Math.trunc(Number(userId));
  if (product.freeStandardCases || product.freeVipCases) {
    await run(
      env,
      `UPDATE player_meta
          SET stats = json_set(
                COALESCE(stats, '{}'),
                '$.free_standard_cases',
                MAX(0, CAST(COALESCE(json_extract(stats, '$.free_standard_cases'), 0) - ? AS INTEGER)),
                '$.free_vip_cases',
                MAX(0, CAST(COALESCE(json_extract(stats, '$.free_vip_cases'), 0) - ? AS INTEGER))
              ),
              updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      product.freeStandardCases || 0,
      product.freeVipCases || 0,
      uid,
    );
  }
  if (product.cosmeticGrant && product.cosmeticGrant.id) {
    const prof = await getOrCreateMetaProfile(env, uid);
    const cid = product.cosmeticGrant.id;
    const owned = (Array.isArray(prof.owned_cosmetics) ? prof.owned_cosmetics : []).filter((x) => x !== cid);
    const selected = { ...(prof.selected_cosmetics || {}) } as Record<string, string>;
    for (const [slot, val] of Object.entries(selected)) {
      if (val === cid) delete selected[slot];
    }
    await run(
      env,
      "UPDATE player_meta SET owned_cosmetics = ?, selected_cosmetics = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?",
      JSON.stringify(owned),
      JSON.stringify(selected),
      uid,
    );
  }
  if (!product.vipDays && !product.seasonPremium && !product.oneTime) return;
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return;

  let nextVipUntil = row.vip_until;
  if (product.vipDays && product.vipDays > 0 && row.vip_until) {
    const curMs = Date.parse(row.vip_until);
    if (Number.isFinite(curMs)) {
      const reduced = curMs - product.vipDays * 86_400_000;
      nextVipUntil = reduced > Date.now() ? new Date(reduced).toISOString() : null;
    }
  }
  const nextPrem = product.seasonPremium === SEASON_ID ? 0 : Number(row.bp_premium || 0);
  const boughtOnce = new Set<string>(jparse<string[]>(row.bought_once, []));
  if (product.oneTime) boughtOnce.delete(product.sku);

  await run(
    env,
    `UPDATE player_monetization
        SET vip_until = ?, bp_premium = ?, bought_once = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?`,
    nextVipUntil,
    nextPrem,
    JSON.stringify([...boughtOnce]),
    uid,
  );
}

export async function buyProductWithZt(env: Env, userId: number, product: PaymentProduct): Promise<AnyObj> {
  const uid = Math.trunc(Number(userId));
  const price = Math.max(0, Math.trunc(Number(product.ztPrice || 0)));
  if (price <= 0) return { ok: false, error: "Этот товар нельзя купить за 💠 ЗТ" };
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return { ok: false, error: "Магазин временно недоступен" };
  const boughtOnce = jparse<string[]>(row.bought_once, []);
  if (product.oneTime && boughtOnce.includes(product.sku)) {
    return { ok: false, error: "Этот набор уже куплен" };
  }
  if (product.seasonPremium === SEASON_ID && row.bp_premium) {
    return { ok: false, error: "Премиум Пропуск Смены уже активен" };
  }
  if (product.vipDays && product.vipDays > 0 && row.vip_until) {
    const curMs = Date.parse(row.vip_until);
    if (Number.isFinite(curMs) && curMs > Date.now() + 170 * 86_400_000) {
      return { ok: false, error: "VIP уже продлён почти до лимита (180 дней)" };
    }
  }
  await getOrCreateMetaProfile(env, uid);
  const charged = await run(
    env,
    `UPDATE player_meta
        SET tugriki = tugriki - ?,
            tugriki_paid = tugriki_paid - ?,
            updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND tugriki >= ? AND COALESCE(tugriki_paid, 0) >= ?`,
    price,
    price,
    uid,
    price,
    price,
  );
  if (charged !== 1) {
    return { ok: false, error: `Нужно ${price} 💠 ЗТ (Звёздных тугриков)` };
  }
  try {
    await grantPurchaseEntitlements(env, uid, product);
  } catch (err) {
    console.error("buyProductWithZt entitlement grant failed, refunding ZT:", err);
    await run(
      env,
      "UPDATE player_meta SET tugriki = tugriki + ?, tugriki_paid = tugriki_paid + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?",
      price,
      price,
      uid,
    ).catch(() => undefined);
    return { ok: false, error: "Не удалось выдать набор, 💠 ЗТ возвращены" };
  }
  return {
    ok: true,
    sku: product.sku,
    spent_zt: price,
    profile: await getOrCreateMetaProfile(env, uid),
    monetization: await getMonetizationState(env, uid),
  };
}

export async function isVipActive(env: Env, userId: number): Promise<boolean> {
  const row = await ensureMonetizationRow(env, userId);
  if (!row || !row.vip_until) return false;
  const ms = Date.parse(row.vip_until);
  return Number.isFinite(ms) && ms > Date.now();
}

export async function hasBoughtOneTimeSku(env: Env, userId: number, sku: string): Promise<boolean> {
  const row = await ensureMonetizationRow(env, userId);
  if (!row) return false;
  return jparse<string[]>(row.bought_once, []).includes(sku);
}

export async function tryConsumeVipFreeReroll(env: Env, userId: number): Promise<boolean> {
  const uid = Math.trunc(Number(userId));
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return false;
  const vip = isVipActiveAt(row.vip_until);
  if (!vip.active) return false;
  const today = dayKeyUtc7();
  if (row.vip_last_reroll_day === today) return false;
  const changed = await run(
    env,
    `UPDATE player_monetization
        SET vip_last_reroll_day = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND vip_last_reroll_day <> ?`,
    today,
    uid,
    today,
  );
  return changed > 0;
}

export async function getMonetizationState(env: Env, userId: number): Promise<AnyObj> {
  const uid = Math.trunc(Number(userId));
  const row = await ensureMonetizationRow(env, uid);
  const catalog = getMonetizationCatalog();
  const today = dayKeyUtc7();
  const yday = yesterdayKeyUtc7();

  if (!row) {
    return {
      ...catalog,
      vip: { active: false, days_left: 0, until: null, claimed_today: false, free_reroll_avail: false },
      calendar: { streak: 0, claimed_today: false, next_day: 1 },
      season_pass: {
        season_id: SEASON_ID,
        xp: 0,
        tier: 0,
        max_tier: SEASON_MAX_TIER,
        xp_per_tier: SEASON_XP_PER_TIER,
        xp_in_tier: 0,
        is_premium: false,
        claimed_free: [],
        claimed_premium: [],
        claimable_count: 0,
      },
      bought_once: [],
      referrals: { ref_code: defaultRefCode(uid), referred_by: null, invited_count: 0, claimed_milestones: [] },
    };
  }

  const vip = isVipActiveAt(row.vip_until);
  const claimedToday = row.streak_last_day === today;
  const streakBase = claimedToday || row.streak_last_day === yday ? Math.max(0, Number(row.streak_count || 0)) : 0;
  const nextDay = claimedToday ? (((Math.max(1, streakBase) - 1) % 7) + 1) : ((streakBase % 7) + 1);

  const bpXp = Math.max(0, Math.trunc(Number(row.bp_xp || 0)));
  const tier = Math.min(SEASON_MAX_TIER, Math.floor(bpXp / SEASON_XP_PER_TIER));
  const isPrem = Boolean(row.bp_premium);
  const claimedFree = jparse<number[]>(row.bp_claimed_free, []).map(Number);
  const claimedPrem = jparse<number[]>(row.bp_claimed_prem, []).map(Number);
  const cfSet = new Set(claimedFree);
  const cpSet = new Set(claimedPrem);
  let claimable = 0;
  for (let t = 1; t <= tier; t += 1) {
    if (!cfSet.has(t)) claimable += 1;
    if (isPrem && !cpSet.has(t)) claimable += 1;
  }

  const invRow = await first<{ c: number }>(
    env,
    "SELECT COUNT(*) AS c FROM player_monetization WHERE referred_by = ?",
    uid,
  );
  const invitedCount = Math.max(0, Number(invRow?.c || 0));

  return {
    ...catalog,
    vip: {
      active: vip.active,
      days_left: vip.daysLeft,
      until: vip.until,
      claimed_today: row.vip_last_claim_day === today,
      free_reroll_avail: vip.active && row.vip_last_reroll_day !== today,
    },
    calendar: {
      streak: streakBase,
      claimed_today: claimedToday,
      next_day: nextDay,
    },
    season_pass: {
      season_id: SEASON_ID,
      xp: bpXp,
      tier,
      max_tier: SEASON_MAX_TIER,
      xp_per_tier: SEASON_XP_PER_TIER,
      xp_in_tier: tier >= SEASON_MAX_TIER ? SEASON_XP_PER_TIER : (bpXp % SEASON_XP_PER_TIER),
      is_premium: isPrem,
      claimed_free: claimedFree,
      claimed_premium: claimedPrem,
      claimable_count: claimable,
    },
    bought_once: jparse<string[]>(row.bought_once, []),
    referrals: {
      ref_code: row.ref_code || defaultRefCode(uid),
      referred_by: row.referred_by || null,
      invited_count: invitedCount,
      claimed_milestones: jparse<number[]>(row.ref_milestones, []).map(Number),
    },
  };
}

export async function claimDailyStreak(env: Env, userId: number): Promise<AnyObj> {
  const uid = Math.trunc(Number(userId));
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return { ok: false, error: "Система календаря временно недоступна" };
  const today = dayKeyUtc7();
  const yday = yesterdayKeyUtc7();
  if (row.streak_last_day === today) return { ok: false, error: "Награда дня уже забрана" };

  const newStreak = row.streak_last_day === yday ? Math.max(0, Number(row.streak_count || 0)) + 1 : 1;
  const daySlot = ((newStreak - 1) % 7) + 1;
  const def = DAILY_STREAK_REWARDS[daySlot - 1] || DAILY_STREAK_REWARDS[0];

  const claimed = await run(
    env,
    `UPDATE player_monetization
        SET streak_count = ?, streak_last_day = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND streak_last_day <> ?`,
    newStreak,
    today,
    uid,
    today,
  );
  if (!claimed) return { ok: false, error: "Награда дня уже забрана" };

  const granted = await grantRewardBundle(env, uid, def.rewards);
  return {
    ok: true,
    day: daySlot,
    streak: newStreak,
    granted,
    profile: await getOrCreateMetaProfile(env, uid),
    monetization: await getMonetizationState(env, uid),
  };
}

export async function claimVipDaily(env: Env, userId: number): Promise<AnyObj> {
  const uid = Math.trunc(Number(userId));
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return { ok: false, error: "VIP-система временно недоступна" };
  const vip = isVipActiveAt(row.vip_until);
  if (!vip.active) return { ok: false, error: "Требуется активный VIP-пропуск «Крыша 90-х»" };
  const today = dayKeyUtc7();
  if (row.vip_last_claim_day === today) return { ok: false, error: "Ежедневная награда VIP уже забрана" };

  const claimed = await run(
    env,
    `UPDATE player_monetization
        SET vip_last_claim_day = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND vip_last_claim_day <> ?`,
    today,
    uid,
    today,
  );
  if (!claimed) return { ok: false, error: "Ежедневная награда VIP уже забрана" };

  const granted = await grantRewardBundle(env, uid, { tugriki: VIP_DAILY_TUGRIKI, bp_xp: VIP_DAILY_BP_XP });
  return {
    ok: true,
    granted,
    profile: await getOrCreateMetaProfile(env, uid),
    monetization: await getMonetizationState(env, uid),
  };
}

export async function claimPassTier(env: Env, userId: number, tierNum: number, track: "free" | "premium"): Promise<AnyObj> {
  const uid = Math.trunc(Number(userId));
  const t = Math.trunc(Number(tierNum));
  if (!(t >= 1 && t <= SEASON_MAX_TIER)) return { ok: false, error: "Неверный уровень пропуска" };
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return { ok: false, error: "Пропуск временно недоступен" };

  const unlockedTier = Math.min(SEASON_MAX_TIER, Math.floor(Math.max(0, Number(row.bp_xp || 0)) / SEASON_XP_PER_TIER));
  if (t > unlockedTier) return { ok: false, error: "Этот уровень пропуска ещё не открыт" };
  if (track === "premium" && !row.bp_premium) return { ok: false, error: "Нужен Премиум Пропуск Смены" };

  const col = track === "premium" ? "bp_claimed_prem" : "bp_claimed_free";
  const rawPrev = track === "premium" ? row.bp_claimed_prem : row.bp_claimed_free;
  const list = jparse<number[]>(rawPrev, []).map(Number);
  if (list.includes(t)) return { ok: false, error: "Награда уже забрана" };
  const nextList = [...new Set([...list, t])].sort((a, b) => a - b);

  const changed = await run(
    env,
    `UPDATE player_monetization
        SET ${col} = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND ${col} = ?`,
    JSON.stringify(nextList),
    uid,
    rawPrev,
  );
  if (!changed) return { ok: false, error: "Награда уже обработана" };

  const tierDef = SEASON_PASS_TIERS[t - 1];
  const rw = track === "premium" ? tierDef.premium : tierDef.free;
  const granted = await grantRewardBundle(env, uid, rw);
  return {
    ok: true,
    tier: t,
    track,
    granted,
    profile: await getOrCreateMetaProfile(env, uid),
    monetization: await getMonetizationState(env, uid),
  };
}

export async function claimAllPassRewards(env: Env, userId: number): Promise<AnyObj> {
  const uid = Math.trunc(Number(userId));
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return { ok: false, error: "Пропуск временно недоступен" };
  const unlockedTier = Math.min(SEASON_MAX_TIER, Math.floor(Math.max(0, Number(row.bp_xp || 0)) / SEASON_XP_PER_TIER));
  const isPrem = Boolean(row.bp_premium);
  const cf = new Set<number>(jparse<number[]>(row.bp_claimed_free, []).map(Number));
  const cp = new Set<number>(jparse<number[]>(row.bp_claimed_prem, []).map(Number));

  const toGrant: RewardBundle[] = [];
  for (let t = 1; t <= unlockedTier; t += 1) {
    const def = SEASON_PASS_TIERS[t - 1];
    if (!cf.has(t)) {
      cf.add(t);
      toGrant.push(def.free);
    }
    if (isPrem && !cp.has(t)) {
      cp.add(t);
      toGrant.push(def.premium);
    }
  }
  if (!toGrant.length) return { ok: false, error: "Нет доступных наград пропуска" };

  const changed = await run(
    env,
    `UPDATE player_monetization
        SET bp_claimed_free = ?, bp_claimed_prem = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND bp_claimed_free = ? AND bp_claimed_prem = ?`,
    JSON.stringify([...cf].sort((a, b) => a - b)),
    JSON.stringify([...cp].sort((a, b) => a - b)),
    uid,
    row.bp_claimed_free,
    row.bp_claimed_prem,
  );
  if (!changed) return { ok: false, error: "Попробуй ещё раз" };

  const total: RewardBundle = {};
  const cosmetics: string[] = [];
  for (const rw of toGrant) {
    const g = await grantRewardBundle(env, uid, rw);
    if (g.tugriki) total.tugriki = (total.tugriki || 0) + g.tugriki;
    if (g.tugriki_paid) total.tugriki_paid = (total.tugriki_paid || 0) + g.tugriki_paid;
    if (g.free_cases) total.free_cases = (total.free_cases || 0) + g.free_cases;
    if (g.free_vip_cases) total.free_vip_cases = (total.free_vip_cases || 0) + g.free_vip_cases;
    if (g.cosmetic) cosmetics.push(g.cosmetic);
  }
  return {
    ok: true,
    claimed_count: toGrant.length,
    granted: { ...total, cosmetics },
    profile: await getOrCreateMetaProfile(env, uid),
    monetization: await getMonetizationState(env, uid),
  };
}

export async function redeemPromoCode(env: Env, userId: number, rawCode: string): Promise<AnyObj> {
  const uid = Math.trunc(Number(userId));
  const code = String(rawCode || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
  if (!code) return { ok: false, error: "Введи промокод" };
  const row = await ensureMonetizationRow(env, uid);
  if (!row) return { ok: false, error: "Промокоды временно недоступны" };

  const promo = await first<{ code: string; reward_json: string; max_uses: number; used_count: number; active: number }>(
    env,
    "SELECT code, reward_json, max_uses, used_count, active FROM promo_codes WHERE code = ?",
    code,
  );
  if (!promo || !promo.active) return { ok: false, error: "Промокод не найден" };
  if (Number(promo.used_count) >= Number(promo.max_uses)) return { ok: false, error: "Лимит активаций промокода исчерпан" };

  const already = await first<{ ok: number }>(
    env,
    "SELECT 1 AS ok FROM promo_redemptions WHERE user_id = ? AND code = ?",
    uid,
    code,
  );
  if (already) return { ok: false, error: "Ты уже активировал этот промокод" };

  const inserted = await run(
    env,
    "INSERT OR IGNORE INTO promo_redemptions (user_id, code) VALUES (?, ?)",
    uid,
    code,
  );
  if (!inserted) return { ok: false, error: "Ты уже активировал этот промокод" };

  const bumped = await run(
    env,
    "UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ? AND used_count < max_uses",
    code,
  );
  if (!bumped) {
    await run(env, "DELETE FROM promo_redemptions WHERE user_id = ? AND code = ?", uid, code);
    return { ok: false, error: "Лимит активаций промокода исчерпан" };
  }

  const reward = jparse<RewardBundle>(promo.reward_json, {});
  const granted = await grantRewardBundle(env, uid, reward);
  return {
    ok: true,
    code,
    granted,
    profile: await getOrCreateMetaProfile(env, uid),
    monetization: await getMonetizationState(env, uid),
  };
}

export async function applyReferralCode(env: Env, userId: number, rawCode: string): Promise<AnyObj> {
  const uid = Math.trunc(Number(userId));
  const code = String(rawCode || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
  if (!code) return { ok: false, error: "Введи код приглашения" };
  const me = await ensureMonetizationRow(env, uid);
  if (!me) return { ok: false, error: "Рефералы временно недоступны" };
  if (me.referred_by) return { ok: false, error: "Ты уже активировал приглашение" };
  if (me.ref_code === code) return { ok: false, error: "Нельзя ввести собственный код" };

  const inviter = await first<{ user_id: number; ref_milestones: string }>(
    env,
    "SELECT user_id, ref_milestones FROM player_monetization WHERE ref_code = ?",
    code,
  );
  if (!inviter || Number(inviter.user_id) === uid) return { ok: false, error: "Код друга не найден" };
  const inviterId = Number(inviter.user_id);

  const bound = await run(
    env,
    "UPDATE player_monetization SET referred_by = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND referred_by IS NULL",
    inviterId,
    uid,
  );
  if (!bound) return { ok: false, error: "Ты уже активировал приглашение" };

  const inviteeGranted = await grantRewardBundle(env, uid, REFERRAL_REWARDS.invitee);
  await grantRewardBundle(env, inviterId, REFERRAL_REWARDS.inviter);

  // Check inviter milestones (3 / 10 friends)
  const cntRow = await first<{ c: number }>(
    env,
    "SELECT COUNT(*) AS c FROM player_monetization WHERE referred_by = ?",
    inviterId,
  );
  const totalInv = Number(cntRow?.c || 0);
  const claimedM = new Set<number>(jparse<number[]>(inviter.ref_milestones, []).map(Number));
  let mChanged = false;
  for (const ms of REFERRAL_REWARDS.milestones) {
    if (totalInv >= ms.count && !claimedM.has(ms.count)) {
      claimedM.add(ms.count);
      mChanged = true;
      await grantRewardBundle(env, inviterId, ms.rewards);
    }
  }
  if (mChanged) {
    await run(
      env,
      "UPDATE player_monetization SET ref_milestones = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?",
      JSON.stringify([...claimedM].sort((a, b) => a - b)),
      inviterId,
    );
  }

  return {
    ok: true,
    granted: inviteeGranted,
    profile: await getOrCreateMetaProfile(env, uid),
    monetization: await getMonetizationState(env, uid),
  };
}
