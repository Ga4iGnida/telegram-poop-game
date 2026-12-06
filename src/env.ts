export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  RAID_FEED?: DurableObjectNamespace;

  BOT_TOKEN: string;
  CF_VERSION_METADATA?: { id?: string; tag?: string; timestamp?: string };

  ADMIN_ID?: string;
  ADMIN_USERNAME?: string;

  PUBLIC_URL?: string;
  GAME_SHORT_NAME?: string;
  BOT_USERNAME?: string;

  // Telegram Stars. Disabled unless explicitly switched on, and the bot must
  // pass the same secret when it confirms a successful_payment.
  PAYMENTS_ENABLED?: string;
  PAYMENTS_WEBHOOK_SECRET?: string;
}
