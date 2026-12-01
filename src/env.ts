export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;

  BOT_TOKEN: string;

  ADMIN_ID?: string;
  ADMIN_USERNAME?: string;

  PUBLIC_URL?: string;
  GAME_SHORT_NAME?: string;
  BOT_USERNAME?: string;
}
