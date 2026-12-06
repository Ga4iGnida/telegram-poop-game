-- One-time combat tickets and idempotent in-game purchases.
CREATE TABLE IF NOT EXISTS combat_tickets (
  user_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  battle_id TEXT NOT NULL,
  ticket_hash TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'story',
  stage INTEGER NOT NULL DEFAULT 0,
  difficulty INTEGER NOT NULL DEFAULT 0,
  hero TEXT NOT NULL DEFAULT 'tanya',
  payload_hash TEXT NOT NULL DEFAULT '',
  consumed_at TEXT,
  verdict TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, run_id, battle_id)
);

CREATE INDEX IF NOT EXISTS idx_combat_tickets_consumed
  ON combat_tickets (consumed_at);

-- Recovery ledger for soft-currency purchases. A row is created before any
-- balance change, so a crash after debit can be resumed without charging twice.
CREATE TABLE IF NOT EXISTS game_shop_purchases (
  user_id INTEGER NOT NULL,
  purchase_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  day_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  paid INTEGER NOT NULL DEFAULT 0,
  price INTEGER NOT NULL DEFAULT 0,
  result_json TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, purchase_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_game_shop_purchases_daily
  ON game_shop_purchases (user_id, kind, ref, day_key)
  WHERE kind = 'daily_card';

-- D1 batches are atomic. A debit that would overdraw aborts the whole batch,
-- so a purchase can never be marked paid without the balance change.
CREATE TRIGGER IF NOT EXISTS trg_player_meta_balance_guard
BEFORE UPDATE OF tugriki ON player_meta
WHEN NEW.tugriki < 0
BEGIN
  SELECT RAISE(ABORT, 'insufficient_tugriki');
END;
