import type { Env } from "./env";
import { apiError, json, redirect, text } from "./lib/http";
import { handleGameApi } from "./api/game";
import { handleRaidApi } from "./api/raid";
import { handleMetaApi } from "./api/meta";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/health") return text("Game is running!");
      if (url.pathname === "/api/game/version") {
        return json({ ok: true, version: env.CF_VERSION_METADATA?.id || "dev" });
      }
      if (url.pathname === "/" || url.pathname === "/game") return redirect(`/game/${url.search}`);
      if (url.pathname.startsWith("/api/")) {
        const res = (await handleGameApi(req, env, ctx)) || (await handleRaidApi(req, env)) || (await handleMetaApi(req, env));
        return res || apiError(404, "not_found");
      }
      if (url.pathname === "/game/" || url.pathname === "/game/index.html") {
        const res = await env.ASSETS.fetch(req);
        const headers = new Headers(res.headers);
        headers.set("cache-control", "no-cache, no-store, must-revalidate");
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
      }
      return await env.ASSETS.fetch(req);
    } catch (err) {
      console.error("unhandled", err);
      return json({ ok: false, error: "internal" }, { status: 500 });
    }
  },
};
