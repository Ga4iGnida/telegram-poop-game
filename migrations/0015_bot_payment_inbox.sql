-- Shared-D1 canonical copy of the Bot Worker payment inbox. The bot keeps a
-- compatible mirror in its own migrations for local tests; this is the schema
-- the owner applies before deploying either Worker.
CREATE TABLE IF NOT EXISTS bot_payment_events (
  id TEXT PRIMARY KEY,
  update_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_bot_payment_events_status
  ON bot_payment_events (status, created_at);
