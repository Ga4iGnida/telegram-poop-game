import { baseGameConfig } from "../game/config";

export interface PaymentProduct {
  sku: string;
  title: string;
  description: string;
  stars: number;
  tugriki: number;
  ztPrice?: number;
  category?: "bundle" | "vip" | "pass" | "tugriki" | "case" | "cosmetic";
  badge?: string;
  short?: string;
  featured?: boolean;
  vipDays?: number;
  seasonPremium?: string;
  oneTime?: boolean;
  freeStandardCases?: number;
  freeVipCases?: number;
  cosmeticGrant?: { slot: string; id: string };
}

export interface RewardBundle {
  tugriki?: number;
  tugriki_paid?: number;
  free_cases?: number;
  free_vip_cases?: number;
  bp_xp?: number;
  cosmetic?: string;
}

export interface SeasonTierDef {
  tier: number;
  free: RewardBundle;
  premium: RewardBundle;
}

export interface StreakDayDef {
  day: number;
  label: string;
  rewards: RewardBundle;
}

export const SEASON_ID = "s1_cassette94";
export const SEASON_NAME = "Сезон 1: Кассета 94";
export const SEASON_XP_PER_TIER = 100;
export const SEASON_MAX_TIER = 20;

export const VIP_DAILY_TUGRIKI = 150;
export const VIP_DAILY_BP_XP = 25;

// Balanced Fortnite-style economy:
// 1 VIP Case = 450 💠 ЗТ (or 50 ⭐ directly; ×5 = 2 250 💠 ЗТ or 225 ⭐).
// Base exchange rate: ~8.3–11.1 💠 ЗТ per 1 ⭐ Telegram Star (with honest volume bonus).
export const PAYMENT_PRODUCTS: Record<string, PaymentProduct> = {
  starter_pack: {
    sku: "starter_pack",
    title: "Стартовый набор Бийск-94",
    description: "300 💠 ЗТ + 7 дней VIP «Крыша 90-х» + 1 стандартный кейс. Доступен один раз.",
    stars: 50,
    tugriki: 300,
    ztPrice: 500,
    category: "bundle",
    badge: "СТАРТ · 1 РАЗ",
    short: "300 💠 ЗТ + 7 дн. VIP + 1 Кейс",
    featured: true,
    vipDays: 7,
    freeStandardCases: 1,
    oneTime: true,
  },
  vip_pass_30d: {
    sku: "vip_pass_30d",
    title: "VIP «Крыша 90-х» (30 дней)",
    description: "350 💠 ЗТ сразу (при оплате Stars) + 30 дней VIP: +15% 🪙 тугриков за бои, +10% БП XP, +150 🪙 и +25 БП XP ежедневно, бесплатный реролл витрины, золотой бейдж VIP.",
    stars: 149,
    tugriki: 350,
    ztPrice: 1400,
    category: "vip",
    badge: "ХИТ · VIP 30 ДНЕЙ",
    short: "30 дн. VIP (+15% 🪙, +10% БП XP) · +350 💠 ЗТ за ⭐",
    featured: true,
    vipDays: 30,
  },
  bp_s1_premium: {
    sku: "bp_s1_premium",
    title: "Премиум Пропуск Смены",
    description: "250 💠 ЗТ сразу + премиум-дорожка всех 20 уровней «Сезона 1: Кассета 94» (возвращает до 1 450 💠 ЗТ и 4 косметики!).",
    stars: 199,
    tugriki: 250,
    ztPrice: 1800,
    category: "pass",
    badge: "20 УРОВНЕЙ · СЕЗОН 1",
    short: "250 💠 ЗТ + Премиум БП",
    featured: true,
    seasonPremium: SEASON_ID,
    oneTime: true,
  },
  zt_250: {
    sku: "zt_250",
    title: "Горсть · 250 💠 ЗТ",
    description: "Пакет Звёздных Тугриков (💠 ЗТ) для премиум-косметики, пропуска и VIP-кейсов.",
    stars: 30,
    tugriki: 250,
    category: "tugriki",
    badge: "СТАРТ",
    short: "250 💠 ЗТ",
  },
  zt_800: {
    sku: "zt_800",
    title: "Мешок · 800 💠 ЗТ",
    description: "Пакет Звёздных Тугриков (+7% выгоды).",
    stars: 90,
    tugriki: 800,
    category: "tugriki",
    badge: "+7% ВЫГОДА",
    short: "800 💠 ЗТ",
  },
  zt_2000: {
    sku: "zt_2000",
    title: "Сейф Дым'Ока · 2 000 💠 ЗТ",
    description: "Популярный пакет Звёздных Тугриков (+20% выгоды).",
    stars: 200,
    tugriki: 2000,
    category: "tugriki",
    badge: "ХИТ · +20%",
    short: "2 000 💠 ЗТ",
  },
  zt_5000: {
    sku: "zt_5000",
    title: "Касса Бийска · 5 000 💠 ЗТ",
    description: "Максимальный пакет Звёздных Тугриков (+33% выгоды).",
    stars: 450,
    tugriki: 5000,
    category: "tugriki",
    badge: "МАКС · +33%",
    short: "5 000 💠 ЗТ",
  },
};

export const DIRECT_CASE_PRODUCTS: Record<string, PaymentProduct> = {
  direct_vip_case_1: {
    sku: "direct_vip_case_1",
    title: "VIP-кейс «Звёздный» ×1",
    description: "1 билет на открытие VIP-кейса «Звёздный» напрямую за Telegram Stars.",
    stars: 50,
    tugriki: 0,
    category: "case",
    badge: "VIP ×1",
    short: "1 VIP-кейс",
    freeVipCases: 1,
  },
  direct_vip_case_5: {
    sku: "direct_vip_case_5",
    title: "VIP-кейс «Звёздный» ×5",
    description: "5 билетов на открытие VIP-кейсов «Звёздный» со скидкой 10% за Telegram Stars.",
    stars: 225,
    tugriki: 0,
    category: "case",
    badge: "VIP ×5 · -10%",
    short: "5 VIP-кейсов",
    freeVipCases: 5,
  },
};

export const DAILY_STREAK_REWARDS: StreakDayDef[] = [
  { day: 1, label: "100 🪙", rewards: { tugriki: 100, bp_xp: 20 } },
  { day: 2, label: "140 🪙", rewards: { tugriki: 140, bp_xp: 25 } },
  { day: 3, label: "1 Кейс", rewards: { free_cases: 1, bp_xp: 30 } },
  { day: 4, label: "15 💠 + 150 🪙", rewards: { tugriki: 150, tugriki_paid: 15, bp_xp: 35 } },
  { day: 5, label: "240 🪙", rewards: { tugriki: 240, bp_xp: 40 } },
  { day: 6, label: "1 Кейс + 150 🪙", rewards: { tugriki: 150, free_cases: 1, bp_xp: 50 } },
  { day: 7, label: "40 💠 + 2 Кейса", rewards: { tugriki: 350, tugriki_paid: 40, free_cases: 2, bp_xp: 80 } },
];

// Free track totals +500 💠 ЗТ (Fortnite-style free earnable premium currency).
// Premium track totals +1 450 💠 ЗТ + 4 exclusive cosmetics + cases.
export const SEASON_PASS_TIERS: SeasonTierDef[] = [
  { tier: 1,  free: { tugriki: 100 },                     premium: { tugriki_paid: 80, free_cases: 1 } },
  { tier: 2,  free: { tugriki: 120 },                     premium: { tugriki: 220 } },
  { tier: 3,  free: { tugriki_paid: 50 },                 premium: { tugriki_paid: 90 } },
  { tier: 4,  free: { tugriki: 140 },                     premium: { tugriki: 260, free_cases: 1 } },
  { tier: 5,  free: { tugriki: 160, free_cases: 1 },      premium: { tugriki_paid: 100, cosmetic: "vfx_vhs" } },
  { tier: 6,  free: { tugriki: 150 },                     premium: { tugriki: 300 } },
  { tier: 7,  free: { tugriki_paid: 60 },                 premium: { tugriki_paid: 110, free_cases: 1 } },
  { tier: 8,  free: { free_cases: 1 },                    premium: { tugriki: 320 } },
  { tier: 9,  free: { tugriki: 180 },                     premium: { tugriki_paid: 110 } },
  { tier: 10, free: { tugriki: 220, free_cases: 1 },      premium: { tugriki_paid: 150, cosmetic: "frame_neon_hookah" } },
  { tier: 11, free: { tugriki_paid: 70 },                 premium: { tugriki: 350, free_cases: 1 } },
  { tier: 12, free: { tugriki: 200 },                     premium: { tugriki_paid: 120 } },
  { tier: 13, free: { free_cases: 1 },                    premium: { tugriki: 380, free_cases: 1 } },
  { tier: 14, free: { tugriki_paid: 80 },                 premium: { tugriki_paid: 130 } },
  { tier: 15, free: { tugriki: 260, free_cases: 1 },      premium: { tugriki_paid: 160, cosmetic: "back_velvet" } },
  { tier: 16, free: { tugriki: 220 },                     premium: { tugriki: 420 } },
  { tier: 17, free: { tugriki_paid: 100 },                premium: { tugriki_paid: 140, free_cases: 1 } },
  { tier: 18, free: { tugriki: 250 },                     premium: { tugriki: 450 } },
  { tier: 19, free: { tugriki: 280, free_cases: 1 },      premium: { tugriki_paid: 160, free_cases: 2 } },
  { tier: 20, free: { tugriki: 400, tugriki_paid: 140, free_cases: 1 }, premium: { tugriki_paid: 100, free_vip_cases: 1, cosmetic: "frame_gold_top" } },
];

export const REFERRAL_REWARDS = {
  invitee: { tugriki: 250, tugriki_paid: 25, free_cases: 1, bp_xp: 40 } as RewardBundle,
  inviter: { tugriki: 350, tugriki_paid: 40, free_cases: 1, bp_xp: 60 } as RewardBundle,
  milestones: [
    { count: 3, label: "3 друга", rewards: { tugriki: 500, tugriki_paid: 100, free_cases: 2, bp_xp: 120 } as RewardBundle },
    { count: 10, label: "10 друзей", rewards: { tugriki: 1200, tugriki_paid: 350, free_cases: 4, bp_xp: 300 } as RewardBundle },
  ],
};

export function cosmeticStarsPrice(item: Record<string, any>): number {
  if (Number(item?.stars) > 0) return Math.trunc(Number(item.stars));
  const price = Math.max(0, Math.trunc(Number(item?.price || 0)));
  if (price <= 0) return 0;
  return item?.premium ? Math.max(15, Math.ceil(price / 9)) : Math.max(10, Math.ceil(price / 25));
}

function resolveCosmeticProduct(sku: string): PaymentProduct | null {
  if (!sku.startsWith("direct_cosmetic:")) return null;
  const cid = sku.slice("direct_cosmetic:".length).trim();
  if (!cid) return null;
  const cosmetics = ((baseGameConfig().meta_config || {}) as Record<string, any>).cosmetics || {};
  for (const [slot, list] of Object.entries(cosmetics)) {
    if (!Array.isArray(list)) continue;
    const item = list.find((x: any) => String(x?.id) === cid);
    if (!item) continue;
    if (item.achievement_only || item.event_top) return null;
    const stars = cosmeticStarsPrice(item);
    if (stars <= 0) return null;
    return {
      sku,
      title: `Косметика: ${String(item.name || cid)}`.slice(0, 32),
      description: String(item.desc || "Эксклюзивная косметика в Гардеробе «Таня против Бывших».").slice(0, 200),
      stars,
      tugriki: 0,
      category: "cosmetic",
      short: String(item.name || cid),
      cosmeticGrant: { slot, id: cid },
    };
  }
  return null;
}

export function paymentProduct(sku: string): PaymentProduct | null {
  if (Object.hasOwn(PAYMENT_PRODUCTS, sku)) return PAYMENT_PRODUCTS[sku];
  if (Object.hasOwn(DIRECT_CASE_PRODUCTS, sku)) return DIRECT_CASE_PRODUCTS[sku];
  return resolveCosmeticProduct(sku);
}

export function getMonetizationCatalog() {
  return {
    season_id: SEASON_ID,
    season_name: SEASON_NAME,
    season_xp_per_tier: SEASON_XP_PER_TIER,
    season_max_tier: SEASON_MAX_TIER,
    vip_daily_tugriki: VIP_DAILY_TUGRIKI,
    vip_daily_bp_xp: VIP_DAILY_BP_XP,
    daily_streak: DAILY_STREAK_REWARDS,
    season_tiers: SEASON_PASS_TIERS,
    referral_rewards: REFERRAL_REWARDS,
  };
}
