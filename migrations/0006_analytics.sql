-- Product analytics: one row per client event. user_id is nullable because
-- guests are tracked too; day is the UTC+7 game day, props_json is capped
-- server-side (2 KB) and never contains IP or other network identifiers.
CREATE TABLE IF NOT EXISTS game_analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  event TEXT NOT NULL,
  props_json TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_game_analytics_events_user_day
  ON game_analytics_events (user_id, day);

CREATE INDEX IF NOT EXISTS idx_game_analytics_events_event_day
  ON game_analytics_events (event, day);
