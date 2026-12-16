-- Production monetization: VIP status, 20-tier Season Pass, 7-day login streak,
-- promo codes & referral milestones (all non-P2W, additive over existing schema).

CREATE TABLE IF NOT EXISTS player_monetization (
  user_id INTEGER PRIMARY KEY,
  vip_until TEXT,
  bp_season TEXT NOT NULL DEFAULT 's1_cassette94',
  bp_xp INTEGER NOT NULL DEFAULT 0,
  bp_premium INTEGER NOT NULL DEFAULT 0,
  bp_claimed_free TEXT NOT NULL DEFAULT '[]',
  bp_claimed_prem TEXT NOT NULL DEFAULT '[]',
  streak_count INTEGER NOT NULL DEFAULT 0,
  streak_last_day TEXT NOT NULL DEFAULT '',
  vip_last_claim_day TEXT NOT NULL DEFAULT '',
  vip_last_reroll_day TEXT NOT NULL DEFAULT '',
  bought_once TEXT NOT NULL DEFAULT '[]',
  ref_code TEXT NOT NULL DEFAULT '',
  referred_by INTEGER,
  ref_milestones TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_player_monetization_ref_code
  ON player_monetization (ref_code)
  WHERE ref_code <> '';

CREATE INDEX IF NOT EXISTS idx_player_monetization_referred_by
  ON player_monetization (referred_by)
  WHERE referred_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS promo_codes (
  code TEXT PRIMARY KEY,
  reward_json TEXT NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 5000,
  used_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS promo_redemptions (
  user_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  redeemed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, code)
);

INSERT OR IGNORE INTO promo_codes (code, reward_json, max_uses, active) VALUES
  ('DYMOK94',   '{"tugriki":300,"free_cases":1,"bp_xp":60}', 10000, 1),
  ('TANYA2026', '{"tugriki":250,"bp_xp":100}', 10000, 1),
  ('CLOUD94',   '{"tugriki":200,"free_cases":1,"bp_xp":50}', 10000, 1);
