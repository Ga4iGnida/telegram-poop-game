const enc = new TextEncoder();
const dec = new TextDecoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function b64urlDecode(input: string): Uint8Array {
  const pad = "=".repeat((4 - (input.length % 4)) % 4);
  const bin = atob(input.replaceAll("-", "+").replaceAll("_", "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const hmacKeyCache = new Map<string, Promise<CryptoKey>>();

function hmacKeyForGame(botToken: string): Promise<CryptoKey> {
  // Legacy contract: HMAC key = sha256("tanya-exes-90s:" + BOT_TOKEN)
  let cached = hmacKeyCache.get(botToken);
  if (!cached) {
    cached = crypto.subtle
      .digest("SHA-256", enc.encode(`tanya-exes-90s:${botToken}`))
      .then((digest) => crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]));
    if (hmacKeyCache.size > 8) hmacKeyCache.clear();
    hmacKeyCache.set(botToken, cached);
  }
  return cached;
}

export async function signGameToken(payload: Record<string, unknown>, botToken: string): Promise<string> {
  const data = { ...payload, ts: Math.floor(Date.now() / 1000) };
  const raw = enc.encode(JSON.stringify(data));
  const b64 = b64urlEncode(raw);
  const key = await hmacKeyForGame(botToken);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(b64)));
  return `${b64}.${bytesToHex(sig).slice(0, 32)}`;
}

export async function verifyGameToken(
  token: string | null | undefined,
  botToken: string,
  maxAgeSec = 86400,
): Promise<Record<string, unknown> | null> {
  if (!token || !token.includes(".")) return null;
  try {
    const dot = token.lastIndexOf(".");
    const b64 = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const key = await hmacKeyForGame(botToken);
    const expected = bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(b64)))).slice(0, 32);
    if (!timingSafeEqual(sig, expected)) return null;
    const data = JSON.parse(dec.decode(b64urlDecode(b64)));
    if (!data || typeof data !== "object") return null;
    const ts = Number(data.ts || 0);
    const now = Math.floor(Date.now() / 1000);
    if (maxAgeSec > 0 && now - ts > maxAgeSec) return null;
    if (ts > now + 300) return null; // tolerate small clock skew, reject future-dated tokens
    return data as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function tokenUserId(payload: Record<string, unknown> | null): number {
  const uid = Number(payload?.uid || 0);
  return Number.isFinite(uid) && uid > 0 ? Math.trunc(uid) : 0;
}
