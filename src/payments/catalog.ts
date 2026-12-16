export interface PaymentProduct {
  sku: string;
  title: string;
  description: string;
  stars: number;
  tugriki: number;
  category?: "bundle" | "vip" | "pass" | "tugriki";
  badge?: string;
  short?: string;
  featured?: boolean;
  vipDays?: number;
  seasonPremium?: string;
  oneTime?: boolean;
}

export interface RewardBundle {
  tugriki?: number;
  tugriki_paid?: number;
  free_cases?: number;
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

// Prices are intentionally server-side. The client only sends a SKU.
// Every SKU keeps stars > 0 and tugriki > 0 for full payment & refund compatibility.
export const PAYMENT_PRODUCTS: Record<string, PaymentProduct> = {
  starter_pack: {
    sku: "starter_pack",
    title: "Стартовый набор Бийск-94",
    description: "1 500 Звёздных Тугриков + 7 дней VIP-статуса «Крыша 90-х». Доступен один раз.",
    stars: 25,
    tugriki: 1500,
    category: "bundle",
    badge: "×2 ВЫГОДА · 1 РАЗ",
    short: "1 500 ⭐ Тугр. + 7 дн. VIP",
    featured: true,
    vipDays: 7,
    oneTime: true,
  },
  vip_pass_30d: {
    sku: "vip_pass_30d",
    title: "VIP «Крыша 90-х» (30 дней)",
    description: "2 000 Звёздных Тугриков сразу + 30 дней VIP: +150 Тугр. и +25 БП XP ежедневно, бесплатный реролл витрины, золотой бейдж VIP.",
    stars: 99,
    tugriki: 2000,
    category: "vip",
    badge: "ХИТ · VIP 30 ДНЕЙ",
    short: "2 000 ⭐ Тугр. + 30 дн. VIP",
    featured: true,
    vipDays: 30,
  },
  bp_s1_premium: {
    sku: "bp_s1_premium",
    title: "Премиум Пропуск Смены",
    description: "2 500 Звёздных Тугриков + премиум-дорожка всех 20 уровней «Сезона 1: Кассета 94».",
    stars: 129,
    tugriki: 2500,
    category: "pass",
    badge: "20 УРОВНЕЙ · СЕЗОН 1",
    short: "2 500 ⭐ Тугр. + Премиум БП",
    featured: true,
    seasonPremium: SEASON_ID,
    oneTime: true,
  },
  tugriki_1500: {
    sku: "tugriki_1500",
    title: "1 500 Тугриков",
    description: "Пакет Звёздных Тугриков для VIP-кейсов и косметики в Гардеробе.",
    stars: 30,
    tugriki: 1500,
    category: "tugriki",
    badge: "СТАРТ",
    short: "1 500 ⭐ Тугр.",
  },
  tugriki_5000: {
    sku: "tugriki_5000",
    title: "5 000 Тугриков",
    description: "Большой пакет Звёздных Тугриков (+25% выгоды).",
    stars: 80,
    tugriki: 5000,
    category: "tugriki",
    badge: "ХИТ · +25%",
    short: "5 000 ⭐ Тугр.",
  },
  tugriki_12000: {
    sku: "tugriki_12000",
    title: "12 000 Тугриков",
    description: "Максимальный популярный пакет Звёздных Тугриков (+33% выгоды).",
    stars: 180,
    tugriki: 12000,
    category: "tugriki",
    badge: "ВЫГОДА +33%",
    short: "12 000 ⭐ Тугр.",
  },
  tugriki_25000: {
    sku: "tugriki_25000",
    title: "Касса Дым'Ока · 25 000 Тугриков",
    description: "Оптовый пакет Звёздных Тугриков для коллекционеров (+43% выгоды).",
    stars: 349,
    tugriki: 25000,
    category: "tugriki",
    badge: "МАКС · +43%",
    short: "25 000 ⭐ Тугр.",
  },
};

export const DAILY_STREAK_REWARDS: StreakDayDef[] = [
  { day: 1, label: "100 ₮", rewards: { tugriki: 100, bp_xp: 20 } },
  { day: 2, label: "140 ₮", rewards: { tugriki: 140, bp_xp: 25 } },
  { day: 3, label: "1 Кейс", rewards: { free_cases: 1, bp_xp: 30 } },
  { day: 4, label: "200 ₮", rewards: { tugriki: 200, bp_xp: 35 } },
  { day: 5, label: "260 ₮", rewards: { tugriki: 260, bp_xp: 40 } },
  { day: 6, label: "1 Кейс + 150 ₮", rewards: { tugriki: 150, free_cases: 1, bp_xp: 50 } },
  { day: 7, label: "500 ₮ + 2 Кейса", rewards: { tugriki: 500, free_cases: 2, bp_xp: 80 } },
];

export const SEASON_PASS_TIERS: SeasonTierDef[] = [
  { tier: 1,  free: { tugriki: 100 },                    premium: { tugriki_paid: 200, free_cases: 1 } },
  { tier: 2,  free: { tugriki: 120 },                    premium: { tugriki: 250 } },
  { tier: 3,  free: { free_cases: 1 },                   premium: { tugriki_paid: 300 } },
  { tier: 4,  free: { tugriki: 140 },                    premium: { tugriki: 300, free_cases: 1 } },
  { tier: 5,  free: { tugriki: 180, free_cases: 1 },     premium: { tugriki_paid: 400, cosmetic: "vfx_vhs" } },
  { tier: 6,  free: { tugriki: 150 },                    premium: { tugriki: 350 } },
  { tier: 7,  free: { tugriki: 160 },                    premium: { tugriki_paid: 350, free_cases: 1 } },
  { tier: 8,  free: { free_cases: 1 },                   premium: { tugriki: 400 } },
  { tier: 9,  free: { tugriki: 180 },                    premium: { tugriki_paid: 400 } },
  { tier: 10, free: { tugriki: 250, free_cases: 1 },     premium: { tugriki_paid: 600, cosmetic: "frame_neon_hookah" } },
  { tier: 11, free: { tugriki: 180 },                    premium: { tugriki: 400, free_cases: 1 } },
  { tier: 12, free: { tugriki: 200 },                    premium: { tugriki_paid: 450 } },
  { tier: 13, free: { free_cases: 1 },                   premium: { tugriki: 450, free_cases: 1 } },
  { tier: 14, free: { tugriki: 220 },                    premium: { tugriki_paid: 500 } },
  { tier: 15, free: { tugriki: 300, free_cases: 1 },     premium: { tugriki_paid: 700, cosmetic: "back_velvet" } },
  { tier: 16, free: { tugriki: 220 },                    premium: { tugriki: 500 } },
  { tier: 17, free: { free_cases: 1 },                   premium: { tugriki_paid: 550, free_cases: 1 } },
  { tier: 18, free: { tugriki: 250 },                    premium: { tugriki: 550 } },
  { tier: 19, free: { tugriki: 280, free_cases: 1 },     premium: { tugriki_paid: 650, free_cases: 2 } },
  { tier: 20, free: { tugriki: 500, free_cases: 2 },     premium: { tugriki_paid: 1200, free_cases: 3, cosmetic: "frame_gold_top" } },
];

export const REFERRAL_REWARDS = {
  invitee: { tugriki: 250, free_cases: 1, bp_xp: 40 } as RewardBundle,
  inviter: { tugriki: 350, free_cases: 1, bp_xp: 60 } as RewardBundle,
  milestones: [
    { count: 3, label: "3 друга", rewards: { tugriki: 600, free_cases: 2, bp_xp: 120 } as RewardBundle },
    { count: 10, label: "10 друзей", rewards: { tugriki: 1800, free_cases: 5, bp_xp: 300 } as RewardBundle },
  ],
};

export function paymentProduct(sku: string): PaymentProduct | null {
  return Object.hasOwn(PAYMENT_PRODUCTS, sku) ? PAYMENT_PRODUCTS[sku] : null;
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
