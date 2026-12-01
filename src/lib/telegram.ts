import type { Env } from "../env";

const API_BASE = "https://api.telegram.org";
let cachedBotUsername = "";

interface TgResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}

export class TelegramApiError extends Error {
  constructor(
    public method: string,
    public code: number,
    public description: string,
    public retryAfter = 0,
  ) {
    super(`Telegram ${method} failed (${code}): ${description}`);
  }
}

export async function tgApi<T = unknown>(
  env: Env,
  method: string,
  payload: Record<string, unknown> = {},
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${API_BASE}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    ...init,
  });
  let body: TgResponse<T>;
  try {
    body = (await res.json()) as TgResponse<T>;
  } catch {
    throw new TelegramApiError(method, res.status, "invalid JSON response");
  }
  if (!body.ok) {
    throw new TelegramApiError(
      method,
      body.error_code ?? res.status,
      body.description ?? "unknown error",
      body.parameters?.retry_after ?? 0,
    );
  }
  return body.result as T;
}

export async function sendMessage(
  env: Env,
  chatId: number | string,
  text: string,
  extra: Record<string, unknown> = {},
): Promise<unknown> {
  return tgApi(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", ...extra });
}

export async function deleteMessage(env: Env, chatId: number | string, messageId: number): Promise<void> {
  try {
    await tgApi(env, "deleteMessage", { chat_id: chatId, message_id: messageId });
  } catch {
    // Best-effort cleanup: the message may already be gone or too old.
  }
}

export async function getBotUsername(env: Env): Promise<string> {
  if (cachedBotUsername) return cachedBotUsername;
  if (env.BOT_USERNAME) {
    cachedBotUsername = env.BOT_USERNAME;
    return cachedBotUsername;
  }
  try {
    const me = await tgApi<{ username?: string }>(env, "getMe");
    cachedBotUsername = me.username || env.BOT_USERNAME || "Ga4iGnida_bot";
  } catch {
    cachedBotUsername = env.BOT_USERNAME || "Ga4iGnida_bot";
  }
  return cachedBotUsername;
}

export async function downloadTelegramFile(env: Env, filePath: string): Promise<Uint8Array | null> {
  const res = await fetch(`${API_BASE}/file/bot${env.BOT_TOKEN}/${filePath}`);
  if (!res.ok) return null;
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}
