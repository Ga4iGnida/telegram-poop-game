import type { Env } from "../env";

type RaidHit = Record<string, unknown> & { seq: number; ts: number };

const HITS_KEY = "raid_hit_feed";
const SEQ_KEY = "raid_hit_seq";
const MAX_HITS = 80;

// Durable Objects are single-threaded per instance: the feed and sequence survive
// isolate restarts and do not consume D1 queries on every hit.
export class RaidFeed implements DurableObject {
  constructor(private state: DurableObjectState, private env: Env) {}

  private async load(): Promise<RaidHit[]> {
    const saved = await this.state.storage.get<RaidHit[]>(HITS_KEY);
    return Array.isArray(saved) ? saved.slice(-MAX_HITS) : [];
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/hit") {
      let body: Record<string, unknown> = {};
      try { body = await request.json() as Record<string, unknown>; } catch { body = {}; }
      return this.state.blockConcurrencyWhile(async () => {
        const stored = await this.state.storage.get([HITS_KEY, SEQ_KEY]);
        const savedHits = stored.get(HITS_KEY);
        const hits: RaidHit[] = Array.isArray(savedHits) ? (savedHits as RaidHit[]).slice(-MAX_HITS) : [];
        const savedSeq = Number(stored.get(SEQ_KEY) || 0);
        const seq = Math.max(savedSeq, hits.length ? Number(hits[hits.length - 1].seq || 0) : 0) + 1;
        const entry: RaidHit = {
          ...body,
          seq,
          ts: Number(body.ts) || Date.now() / 1000,
        };
        hits.push(entry);
        while (hits.length > MAX_HITS) hits.shift();
        await this.state.storage.put({ [HITS_KEY]: hits, [SEQ_KEY]: seq });
        return Response.json({ ok: true, seq });
      });
    }
    if (request.method === "GET" && url.pathname === "/hits") {
      const since = Math.max(0, Number(url.searchParams.get("since") || 0));
      const hits = await this.load();
      return Response.json({ ok: true, hits: hits.filter((h) => Number(h.seq) > since), latest_seq: hits.length ? hits[hits.length - 1].seq : 0 });
    }
    return new Response("not found", { status: 404 });
  }
}
