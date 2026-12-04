import { createHash, createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { signGameToken, verifyGameToken } from "../src/lib/token";
import { readJson } from "../src/lib/http";
import { verifyWebAppInitData, verifyLoginWidget } from "../src/lib/telegram-auth";
import { buildGameConfig } from "../src/game/config";

const BOT_TOKEN = "123456:TEST_TOKEN";

describe("game token", () => {
  it("round-trips payload", async () => {
    const token = await signGameToken({ uid: 42, un: "user", fn: "User" }, BOT_TOKEN);
    const payload = await verifyGameToken(token, BOT_TOKEN);
    expect(payload?.uid).toBe(42);
    expect(payload?.un).toBe("user");
  });

  it("expires game tokens after 24 hours", async () => {
    const now = Date.now();
    const token = await signGameToken({ uid: 42 }, BOT_TOKEN);
    const spy = vi.spyOn(Date, "now").mockReturnValue(now + 24 * 3600_000 + 60_000);
    expect(await verifyGameToken(token, BOT_TOKEN)).toBeNull();
    spy.mockRestore();
  });

  it("rejects tampering and wrong key", async () => {
    const token = await signGameToken({ uid: 42 }, BOT_TOKEN);
    const replacement = token.endsWith("0") ? "1" : "0";
    expect(await verifyGameToken(token.slice(0, -1) + replacement, BOT_TOKEN)).toBeNull();
    expect(await verifyGameToken(token, "another:token")).toBeNull();
  });

  it("matches the legacy Python signature", async () => {
    // Python: hmac(sha256("tanya-exes-90s:" + BOT_TOKEN), b64).hexdigest()[:32]
    const token = await signGameToken({ uid: 7, un: "x", fn: "X" }, BOT_TOKEN);
    const [b64, sig] = token.split(".");
    const key = createHash("sha256").update(`tanya-exes-90s:${BOT_TOKEN}`).digest();
    const expected = createHmac("sha256", key).update(b64).digest("hex").slice(0, 32);
    expect(sig).toBe(expected);
  });
});

describe("telegram auth", () => {
  it("validates Mini App initData", async () => {
    const user = JSON.stringify({ id: 42, first_name: "Test", username: "test" });
    const authDate = Math.floor(Date.now() / 1000);
    const checkString = `auth_date=${authDate}\nuser=${user}`;
    const secret = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const hash = createHmac("sha256", secret).update(checkString).digest("hex");
    const initData = new URLSearchParams({ auth_date: String(authDate), user, hash }).toString();
    const parsed = await verifyWebAppInitData(initData, BOT_TOKEN);
    expect(parsed?.id).toBe(42);
    expect(await verifyWebAppInitData(initData.replace("42", "43"), BOT_TOKEN)).toBeNull();
  });

  it("validates Login Widget data", async () => {
    const authDate = Math.floor(Date.now() / 1000);
    const data = { id: "42", first_name: "Test", auth_date: String(authDate) };
    const checkString = Object.keys(data).sort().map((k) => `${k}=${data[k as keyof typeof data]}`).join("\n");
    const secret = createHash("sha256").update(BOT_TOKEN).digest();
    const hash = createHmac("sha256", secret).update(checkString).digest("hex");
    const parsed = await verifyLoginWidget({ ...data, hash }, BOT_TOKEN);
    expect(parsed?.id).toBe(42);
  });
});

describe("game config", () => {
  it("ships the full static payload and injects the active raid", () => {
    const cfg = buildGameConfig({}, "sonya_syphilis");
    expect(cfg.hero.id).toBe("tanya");
    expect(Object.keys(cfg.cards).length).toBeGreaterThan(50);
    expect(cfg.raid_event?.id).toBe("sonya_syphilis");
    expect(cfg.meta_config.skill_tree).toBeTruthy();
  });

  it("applies admin overrides", () => {
    const cfg = buildGameConfig(
      { hero: { max_hp: 9999, ult_dmg: 10 }, multipliers: { score: 2 }, cards: { tyson_bez_skidki: { dmg: 12 } } },
      "sonya_syphilis",
    );
    expect(cfg.hero.max_hp).toBe(9999);
    expect(cfg.multipliers.score).toBe(2);
    expect(cfg.hero.ult.desc).toContain("10/13/16/19");
    expect(cfg.cards.tyson_bez_skidki.desc).toContain("12 урона");
  });
});

describe("readJson", () => {
  it("streams a valid small body", async () => {
    const req = new Request("https://example.test", { method: "POST", body: '{"ok":true}' });
    const result = await readJson<{ ok: boolean }>(req, 64);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.ok).toBe(true);
  });

  it("rejects an oversized chunked body without content-length", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"a":"'));
        controller.enqueue(encoder.encode("0123456789"));
        controller.close();
      },
    });
    const req = new Request("https://example.test", {
      method: "POST",
      body,
      duplex: "half",
    } as RequestInit);
    const result = await readJson(req, 8);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(413);
  });
});
