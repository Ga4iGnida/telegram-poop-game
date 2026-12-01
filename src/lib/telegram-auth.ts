const enc = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(keyBytes: Uint8Array, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", keyBytes as unknown as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  language_code?: string;
  is_premium?: boolean;
}

/** Validates Telegram Mini App initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app). */
export async function verifyWebAppInitData(initData: string, botToken: string): Promise<TelegramUser | null> {
  if (!initData || !botToken) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash") || "";
    if (!hash) return null;
    params.delete("hash");
    const checkString = [...params.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const secret = new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey(
      "raw", enc.encode("WebAppData") as unknown as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    ), enc.encode(botToken) as unknown as BufferSource));
    const calc = await hmacHex(secret, checkString);
    if (!timingSafeEqual(calc, hash.toLowerCase())) return null;
    const authDate = Number(params.get("auth_date") || 0);
    if (!authDate || Math.abs(Date.now() / 1000 - authDate) > 86400) return null;
    const user = JSON.parse(params.get("user") || "{}");
    if (!user || !Number(user.id)) return null;
    return user as TelegramUser;
  } catch {
    return null;
  }
}

/** Validates the Telegram Login Widget payload. */
export async function verifyLoginWidget(userObj: unknown, botToken: string): Promise<TelegramUser | null> {
  if (!userObj || typeof userObj !== "object" || Array.isArray(userObj) || !botToken) return null;
  const obj = userObj as Record<string, unknown>;
  const hash = String(obj.hash || "");
  if (!hash || !obj.id) return null;
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k !== "hash" && v !== null && v !== undefined) data[k] = String(v);
  }
  const checkString = Object.keys(data)
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join("\n");
  const secret = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(botToken)));
  const calc = await hmacHex(secret, checkString);
  if (!timingSafeEqual(calc, hash.toLowerCase())) return null;
  const authDate = Number(obj.auth_date || 0);
  if (!authDate || Math.abs(Date.now() / 1000 - authDate) > 86400) return null;
  return { ...(obj as unknown as TelegramUser), id: Number(obj.id) };
}

