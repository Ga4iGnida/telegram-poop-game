-- D1 schema for telegram-poop-bot v2 (Cloudflare Worker)
-- Generated from the SQLite branch of the legacy db/core.py init_db().
-- Apply with: wrangler d1 migrations apply DB --local (or --remote)

CREATE TABLE IF NOT EXISTS admin_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    admin_id INTEGER,
                    admin_username TEXT,
                    action TEXT,
                    detail TEXT
                );

CREATE TABLE IF NOT EXISTS chat_members (
                    chat_id INTEGER,
                    user_id INTEGER,
                    username TEXT DEFAULT '',
                    full_name TEXT DEFAULT '',
                    is_bot INTEGER DEFAULT 0,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (chat_id, user_id)
                );

CREATE TABLE IF NOT EXISTS game_saves (
                    user_id INTEGER PRIMARY KEY,
                    save_json TEXT,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );

CREATE TABLE IF NOT EXISTS game_scores (
                    user_id INTEGER PRIMARY KEY,
                    username TEXT,
                    display_name TEXT,
                    best_score INTEGER DEFAULT 0,
                    max_stage INTEGER DEFAULT 0,
                    wins_count INTEGER DEFAULT 0,
                    best_turns INTEGER DEFAULT 9999,
                    total_runs INTEGER DEFAULT 0,
                    total_damage INTEGER DEFAULT 0,
                    endless_best_score INTEGER DEFAULT 0,
                    endless_best_wave INTEGER DEFAULT 0,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );

CREATE TABLE IF NOT EXISTS messages (
                    chat_id INTEGER,
                    message_id INTEGER,
                    user_id INTEGER,
                    username TEXT,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (chat_id, message_id)
                );

CREATE TABLE IF NOT EXISTS player_achievements (
        user_id BIGINT,
        achievement_id TEXT,
        progress INTEGER DEFAULT 0,
        claimed INTEGER DEFAULT 0,
        PRIMARY KEY (user_id, achievement_id)
    );

CREATE TABLE IF NOT EXISTS player_allies (
        user_id BIGINT,
        ally_id TEXT,
        level INTEGER DEFAULT 1,
        xp INTEGER DEFAULT 0,
        PRIMARY KEY (user_id, ally_id)
    );

CREATE TABLE IF NOT EXISTS player_cards (
        user_id BIGINT,
        card_id TEXT,
        level INTEGER DEFAULT 1,
        PRIMARY KEY (user_id, card_id)
    );

CREATE TABLE IF NOT EXISTS player_daily_shop (
        user_id BIGINT,
        shop_date TEXT,
        slots TEXT DEFAULT '[]',
        reroll_count INTEGER DEFAULT 0,
        PRIMARY KEY (user_id, shop_date)
    );

CREATE TABLE IF NOT EXISTS player_decks (
        user_id BIGINT,
        slot INTEGER DEFAULT 1,
        deck_json TEXT DEFAULT '{}',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, slot)
    );

CREATE TABLE IF NOT EXISTS player_gacha_pity (
        user_id BIGINT,
        banner_id TEXT,
        pulls_since_rare INTEGER DEFAULT 0,
        pulls_since_epic INTEGER DEFAULT 0,
        pulls_since_leg INTEGER DEFAULT 0,
        guaranteed_featured INTEGER DEFAULT 0,
        PRIMARY KEY (user_id, banner_id)
    );

CREATE TABLE IF NOT EXISTS player_meta (
        user_id BIGINT PRIMARY KEY,
        xp BIGINT DEFAULT 0,
        level INTEGER DEFAULT 1,
        tugriki BIGINT DEFAULT 0,
        unlocked_heroes TEXT DEFAULT '["tanya"]',
        story_cleared_tanya INTEGER DEFAULT 0,
        active_hero TEXT DEFAULT 'tanya',
        active_allies TEXT DEFAULT '["liza","rita"]',
        selected_cosmetics TEXT DEFAULT '{"frames":"frame_default","titles":"title_default","card_backs":"back_default","vfx":"vfx_default"}',
        owned_cosmetics TEXT DEFAULT '["frame_default","title_default","back_default","vfx_default"]',
        stats TEXT DEFAULT '{}',
        ascendancy_points_bonus INTEGER DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

CREATE TABLE IF NOT EXISTS player_talents (
        user_id BIGINT PRIMARY KEY,
        unlocked_nodes TEXT DEFAULT '["origin"]',
        ascendancy_id TEXT DEFAULT '',
        ascendancy_nodes TEXT DEFAULT '[]',
        ascendancy_map TEXT DEFAULT '{}',
        reset_count INTEGER DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

CREATE TABLE IF NOT EXISTS raid_daily (
                    event_id TEXT,
                    user_id INTEGER,
                    day_key TEXT,
                    best_damage INTEGER DEFAULT 0,
                    damage_sum INTEGER DEFAULT 0,
                    last_run_damage INTEGER DEFAULT 0,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (event_id, user_id, day_key)
                );

CREATE TABLE IF NOT EXISTS raid_events (
                    event_id TEXT PRIMARY KEY,
                    active INTEGER DEFAULT 1,
                    title TEXT,
                    boss_name TEXT,
                    max_hp INTEGER DEFAULT 500000,
                    current_hp INTEGER DEFAULT 500000,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                , status TEXT DEFAULT 'active', hall_of_fame TEXT DEFAULT '[]', solo_config TEXT DEFAULT '{}');

CREATE TABLE IF NOT EXISTS raid_participants (
                    event_id TEXT,
                    user_id INTEGER,
                    username TEXT DEFAULT '',
                    display_name TEXT DEFAULT 'Игрок',
                    best_run_damage INTEGER DEFAULT 0,
                    total_damage INTEGER DEFAULT 0,
                    runs_count INTEGER DEFAULT 0,
                    kents_killed INTEGER DEFAULT 0,
                    unlocked_pct INTEGER DEFAULT 100,
                    kent_order TEXT DEFAULT '',
                    raid_state_json TEXT DEFAULT '',
                    last_run_id TEXT DEFAULT '',
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (event_id, user_id)
                );

CREATE TABLE IF NOT EXISTS raid_solo_runs (
        user_id BIGINT,
        event_id TEXT,
        run_state TEXT DEFAULT '{}',
        completions_count INTEGER DEFAULT 0,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, event_id)
    );

CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT
                );

CREATE TABLE IF NOT EXISTS target_profiles (
                    username TEXT PRIMARY KEY,
                    auto_poop BOOLEAN DEFAULT 0,
                    stickers TEXT DEFAULT '[]',
                    triggers TEXT DEFAULT '[]',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );

CREATE INDEX IF NOT EXISTS idx_admin_log_recent
                ON admin_log (ts DESC);

CREATE INDEX IF NOT EXISTS idx_chat_members_chat
                ON chat_members (chat_id);

CREATE INDEX IF NOT EXISTS idx_messages_lookup
                ON messages (chat_id, username, user_id, message_id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_uid_recent
                ON messages (user_id, created_at DESC, message_id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_user_recent
                ON messages (username, created_at DESC, message_id DESC);

-- Hot-path indexes (D1 free tier: reduce rows scanned / CPU)
CREATE INDEX IF NOT EXISTS idx_game_scores_rank
  ON game_scores (best_score DESC, wins_count DESC, best_turns ASC, max_stage DESC, user_id ASC);
CREATE INDEX IF NOT EXISTS idx_game_scores_endless
  ON game_scores (endless_best_wave DESC, endless_best_score DESC, user_id ASC);
CREATE INDEX IF NOT EXISTS idx_game_scores_updated
  ON game_scores (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_raid_participants_rank
  ON raid_participants (event_id, total_damage DESC, best_run_damage DESC, kents_killed DESC, user_id ASC);
CREATE INDEX IF NOT EXISTS idx_raid_daily_event_day
  ON raid_daily (event_id, day_key);
CREATE INDEX IF NOT EXISTS idx_messages_created
  ON messages (created_at);


CREATE TABLE IF NOT EXISTS game_run_receipts (
  user_id INTEGER,
  run_id TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, run_id)
);
CREATE INDEX IF NOT EXISTS idx_game_run_receipts_created
  ON game_run_receipts (created_at);

-- Seed data
INSERT OR IGNORE INTO target_profiles (username, auto_poop, stickers, triggers) VALUES ('gromovae1v', 0, '[]', '["я бессердечная черствая тварь", "бессердечная черствая тварь", "черствая тварь", "добро пожаловать в нашу фэмили", "в нашу фэмили", "в фэмили", "а минусы будут", "начальник", "хорошо начальник", "любимый начальник", "вообще", "пасиба", "сиб", "нада", "на красном", "на работе", "окак", "пиздец", "заебись", "не хочу", "слава богу", "ц", "хаха", "😹", "🥲", "🥺", "🥹", "🙏", "😐"]');
INSERT OR IGNORE INTO target_profiles (username, auto_poop, stickers, triggers) VALUES ('durman_zxz', 0, '[]', '["иди в пень", "идите в пень", "да знаю я", "факт", "ваще", "ток", "кст", "кнш", "збс", "хз", "руся", "илья", "ребят", "в бийске", "в бийск", "в нск", "на точке", "колбы", "окак", "пиздец", "заебись", "не хочу", "слава богу", "ХАХА", "😭"]');
INSERT OR IGNORE INTO raid_events (event_id, active, title, boss_name, max_hp, current_hp, status, hall_of_fame, solo_config) VALUES ('vlad_husband', 0, 'Бывший Муж Риты', 'Владосос', 500000, 500000, 'archived', '[]', '{}');
INSERT OR IGNORE INTO raid_events (event_id, active, title, boss_name, max_hp, current_hp, status, hall_of_fame, solo_config) VALUES ('sonya_syphilis', 1, 'Бывшая Артёма', 'Соня Сифилисная', 5000000, 5000000, 'active', '[]', '{}');
