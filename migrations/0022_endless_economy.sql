-- PHASE 7.3: canonical Endless deck/items snapshot and purchase lease metadata.
-- Additive only: legacy runs keep empty defaults and are hydrated on next request.
ALTER TABLE game_endless_runs ADD COLUMN deck_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE game_endless_runs ADD COLUMN deck_levels_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE game_endless_runs ADD COLUMN items_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE game_endless_runs ADD COLUMN last_event_json TEXT NOT NULL DEFAULT '{}';

-- A stale worker must not finish a purchase after another worker reclaimed it.
-- lease_generation increases on every claim; effect statements carry the token.
ALTER TABLE game_shop_purchases ADD COLUMN lease_token TEXT NOT NULL DEFAULT '';
ALTER TABLE game_shop_purchases ADD COLUMN lease_generation INTEGER NOT NULL DEFAULT 0;
