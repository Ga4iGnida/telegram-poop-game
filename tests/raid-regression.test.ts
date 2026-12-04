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
});
