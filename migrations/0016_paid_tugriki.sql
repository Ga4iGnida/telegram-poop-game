-- Split the part of the balance that came from Telegram Stars from earned
-- Tugriki. Existing balances are treated as earned, which is the conservative
-- choice: no legacy balance gains access to paid-only accounting or refunds.
ALTER TABLE player_meta ADD COLUMN tugriki_paid INTEGER NOT NULL DEFAULT 0;
