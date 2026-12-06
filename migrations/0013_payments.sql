-- Telegram Stars orders. Payments stay disabled unless PAYMENTS_ENABLED=true.
CREATE TABLE IF NOT EXISTS game_payment_orders (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  sku TEXT NOT NULL,
  amount_xtr INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'XTR',
  status TEXT NOT NULL DEFAULT 'pending',
  charge_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT,
  delivered_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_game_payment_orders_user
  ON game_payment_orders (user_id, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_game_payment_orders_charge
  ON game_payment_orders (charge_id)
  WHERE charge_id IS NOT NULL;
