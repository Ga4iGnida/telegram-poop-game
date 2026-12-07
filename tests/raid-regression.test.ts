import { describe, expect, it } from "vitest";
import { createTestEnv } from "./helpers/d1";
import {
  getRaidEvent,
  raidEventConfig,
  saveRaidSoloProgress,
  startRaidSoloRun,
  syncRaidDamage,
} from "../src/db/raid";

function sync(
  env: ReturnType<typeof createTestEnv>,
  userId: number,
  runDamage: number,
  runId: string,
  dayKey: string,
  extra: Record<string, unknown> = {},
) {
  return syncRaidDamage(env, {
    eventId: "sonya_syphilis",
    userId,
    username: `u${userId}`,
    displayName: `User ${userId}`,
    runDamage,
    runId,
    dayKey,
    ...extra,
  });
}

describe("raid regression", () => {
  it("does not re-credit a run replayed on the next day", async () => {
    const env = createTestEnv();
    const first = await sync(env, 1, 1000, "run-1", "2026-01-01", { runFinished: true });
    expect(first.delta).toBe(1000);

    // Same run id on a fresh day: the previous day's watermark carries, so no damage is re-added.
    const replay = await sync(env, 1, 1000, "run-1", "2026-01-02", { runFinished: true });
    expect(replay.delta).toBe(0);
    expect(replay.todayDamage).toBe(0);

    const ev = await getRaidEvent(env, "sonya_syphilis");
    expect(ev.current_hp).toBe(first.raid.current_hp);
  });

  it("does not lower the day watermark when a stale sync arrives first", async () => {
    const env = createTestEnv();
    await sync(env, 4, 1000, "run-4", "2026-03-01", { runFinished: true });
    // A stale replay with a lower value must not reset the watermark to 500...
    await sync(env, 4, 500, "run-4", "2026-03-02");
    const r = await sync(env, 4, 1000, "run-4", "2026-03-02");
    expect(r.delta).toBe(0);
  });

  it("accumulates credited damage for the current run only", async () => {
    const env = createTestEnv();
    const a = await sync(env, 2, 600, "run-a", "2026-02-01");
    expect(a.delta).toBe(600);
    expect(a.participant!.last_run_credited).toBe(600);

    const b = await sync(env, 2, 1000, "run-a", "2026-02-01");
    expect(b.delta).toBe(400);
    expect(b.participant!.last_run_credited).toBe(1000);

    // The finish report adds nothing but still carries the full run credit.
    const fin = await sync(env, 2, 1000, "run-a", "2026-02-01", { runFinished: true });
    expect(fin.delta).toBe(0);
    expect(fin.participant!.last_run_credited).toBe(1000);

    // A new run starts its own credit.
    const next = await sync(env, 2, 300, "run-b", "2026-02-01");
    expect(next.participant!.last_run_credited).toBe(300);
  });

  it("caps a solo checkpoint boss HP drop and rejects a forged zero", async () => {
    const env = createTestEnv();
    await startRaidSoloRun(env, 3, "sonya_syphilis");
    const cfg = raidEventConfig(env, "sonya_syphilis");
    const solo = cfg.solo_config || {};
    const soloHp = Number(solo.hp);
    const kentGate = Number(solo.kent_count || (Array.isArray(cfg.kents) ? cfg.kents.length : 0));
    expect(soloHp).toBeGreaterThan(0);
    const half = soloHp - Math.floor(soloHp * 0.5);

    // A single checkpoint cannot drop more than half of the solo HP.
    const first = await saveRaidSoloProgress(env, 3, "sonya_syphilis", { boss_hp: 0, phase_index: 1 });
    expect(first!.run_state.boss_hp).toBe(half);

    // Healing is ignored.
    const heal = await saveRaidSoloProgress(env, 3, "sonya_syphilis", { boss_hp: soloHp, phase_index: 1 });
    expect(heal!.run_state.boss_hp).toBe(half);

    // A zero before the phase/kent gates is clamped instead of accepted.
    const forged = await saveRaidSoloProgress(env, 3, "sonya_syphilis", { boss_hp: 0, phase_index: 1 });
    expect(forged!.run_state.boss_hp).toBe(1);

    // With the gates met, zero is allowed.
    const cleared = await saveRaidSoloProgress(env, 3, "sonya_syphilis", {
      boss_hp: 0,
      phase_index: 5,
      kents_killed: kentGate,
    });
    expect(cleared!.run_state.boss_hp).toBe(0);
  });

  it("verifies solo finish & world raid sync against server game_battles and blocks unverified rewards", async () => {
    const env = createTestEnv();
    const { default: worker } = await import("../src/index");
    const { signGameToken } = await import("../src/lib/token");
    const { getOrCreateMetaProfile } = await import("../src/db/meta");
    const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;
    const tok = await signGameToken({ uid: 77, un: "u77", fn: "U77" }, env.BOT_TOKEN);
    await getOrCreateMetaProfile(env, 77);
    env.__db.prepare("UPDATE player_meta SET story_cleared_tanya = 1 WHERE user_id = 77").run();

    // 1. Unverified solo finish remains provisional and blocks rewards
    const tok76 = await signGameToken({ uid: 76, un: "u76", fn: "U76" }, env.BOT_TOKEN);
    await getOrCreateMetaProfile(env, 76);
    env.__db.prepare("UPDATE player_meta SET story_cleared_tanya = 1 WHERE user_id = 76").run();
    await startRaidSoloRun(env, 76, "sonya_syphilis");
    const unverifiedRes = await worker.fetch(new Request("https://example.test/api/game/raid/solo/finish", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok76}` },
      body: JSON.stringify({ token: tok76, event_id: "sonya_syphilis", won: true }),
    }), env, ctx);
    expect(unverifiedRes.status).toBe(200);
    const unverifiedBody = await unverifiedRes.json() as any;
    expect(unverifiedBody.verification).toBe("provisional");
    expect(unverifiedBody.reward_blocked).toBe("unverified");
    expect(unverifiedBody.rewards).toBeNull();

    // 2. Verified solo finish with finished won game_battles row unlocks clear_tugriki once
    env.__db.prepare(`
      INSERT INTO game_battles (battle_id, user_id, run_id, mode, stage, difficulty, hero, rng_seed, setup_json, state_version, snapshot_json, status, winner, damage, turns)
      VALUES ('raid-solo-b1', 77, 'raid-solo-r1', 'raid', 1, 0, 'tanya', 1, '{}', 1, '{}', 'finished', 'hero', 5000, 5)
    `).run();
    const verifiedRes = await worker.fetch(new Request("https://example.test/api/game/raid/solo/finish", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({ token: tok, event_id: "sonya_syphilis", battle_id: "raid-solo-b1", run_id: "raid-solo-r1", won: true }),
    }), env, ctx);
    expect(verifiedRes.status).toBe(200);
    const verifiedBody = await verifiedRes.json() as any;
    expect(verifiedBody.verification).toBe("verified");
    expect(verifiedBody.verified).toBe(true);
    expect(verifiedBody.reward_blocked).toBeNull();
    expect(verifiedBody.rewards?.tugriki).toBeGreaterThan(0);

    // 3. World raid sync with verified game_battles ignores forged higher client run_damage
    env.__db.prepare(`
      INSERT INTO game_battles (battle_id, user_id, run_id, mode, stage, difficulty, hero, rng_seed, setup_json, state_version, snapshot_json, status, winner, damage, turns)
      VALUES ('raid-world-b1', 77, 'raid-world-r1', 'raid', 1, 0, 'tanya', 1, '{}', 1, '{}', 'finished', 'hero', 1200, 4)
    `).run();
    const syncRes = await worker.fetch(new Request("https://example.test/api/game/raid/sync", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({ token: tok, event_id: "sonya_syphilis", battle_id: "raid-world-b1", run_id: "raid-world-r1", run_damage: 999999, run_finished: true }),
    }), env, ctx);
    expect(syncRes.status).toBe(200);
    const syncBody = await syncRes.json() as any;
    expect(syncBody.verification).toBe("verified");
    expect(syncBody.reward_blocked).toBeNull();
    expect(syncBody.delta).toBe(1200);
  });
});
