// PHASE 4 D1 staging concurrency harness (docs/D1_STAGING_CONCURRENCY.md).
// Runs cases 1-7 against the STAGING worker only. Cases 8-10 need the bot
// worker or fault injection and are reported as BLOCKED.
//
// HTTP uses plain fetch; tokens are minted with node:crypto exactly like
// src/lib/token.ts (signGameToken). SQL evidence is read from the staging D1
// with the already-installed wrangler CLI (no new dependency, no npx).
//
// Usage: node scripts/staging-concurrency.mjs
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const BASE = process.env.STAGING_URL || "https://telegram-poop-game-staging.klaksivex.workers.dev";
const BOT_TOKEN = process.env.STAGING_BOT_TOKEN || "123456:STAGING_TEST_TOKEN";
const ROOT = path.resolve(import.meta.dirname, "..");
const CONFIG = JSON.parse(readFileSync(path.join(ROOT, "src/game/data/config.json"), "utf8"));
const WRANGLER = path.join(ROOT, "node_modules/wrangler/bin/wrangler.js");
const STAMP = Date.now().toString(36);
const SALT = Number(BigInt(Date.now()) % 800000n);

// Fresh numeric uids per run keep reruns from inheriting profile state.
const uidFor = (slot) => 9_000_000 + SALT * 10 + slot;

function signToken(uid) {
  const payload = { uid, un: `stg_${uid}`, fn: `Staging ${uid}`, ts: Math.floor(Date.now() / 1000) };
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const key = createHash("sha256").update(`tanya-exes-90s:${BOT_TOKEN}`).digest();
  const sig = createHmac("sha256", key).update(b64).digest("hex").slice(0, 32);
  return `${b64}.${sig}`;
}

async function http(method, pathname, body, token) {
  const res = await fetch(BASE + pathname, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON error page */ }
  return { status: res.status, data };
}
const post = (p, body, token) => http("POST", p, body, token);
const get = (p, token) => http("GET", p, undefined, token);

function sql(query) {
  const args = [WRANGLER, "d1", "execute", "DB", "--remote", "--env", "staging", "--json", "--command", query];
  let out;
  try {
    out = execFileSync(process.execPath, args, {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e) {
    throw new Error(`wrangler d1 failed: ${String(e.stderr || e.message).slice(0, 500)}`);
  }
  const start = out.indexOf("[");
  if (start < 0) throw new Error(`wrangler returned no JSON: ${out.slice(0, 200)}`);
  return JSON.parse(out.slice(start)).flatMap((r) => r.results || []);
}

function battleSetup(maxHp) {
  const creep = CONFIG.bosses[0].creeps[0];
  const deck = CONFIG.heroes.tanya.starter_deck;
  return {
    seed: 12345,
    hero: { id: "tanya", hp: maxHp, max_hp: maxHp, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
    boss: {
      id: creep.id, hp: creep.max_hp, max_hp: creep.max_hp, block: 0, atk: 0, stage: 1, rating: 1, is_creep: true,
      moves: creep.moves.map((m) => ({ ...m })),
    },
    deck: [...deck],
    hand: [], draw_pile: [], discard_pile: [],
    card_levels: Object.fromEntries(deck.map((c) => [c, 1])),
    items: [],
  };
}

async function startBattle(uid, runId, battleId, extra = {}) {
  const token = signToken(uid);
  // Base hero HP plus the always-unlocked "origin" talent node (+4).
  const base = (Number(CONFIG.heroes.tanya.max_hp) || 84) + Number(CONFIG.meta_config?.skill_tree?.origin?.stats?.max_hp || 0);
  let last = null;
  // Base max HP, then the +12 fork/reward variant, then the one-closed-case pair.
  for (const maxHp of [base, base + 12, base + 2, base + 14]) {
    last = await post("/api/game/run/start", {
      token, run_id: runId, battle_id: battleId, mode: "story", stage: 1, difficulty: 0,
      hero_id: "tanya", setup: battleSetup(maxHp), ...extra,
    }, token);
    if (last.status === 200) return { token, ...last };
    if (String(last.data?.error || "") !== "hero_max_hp_mismatch") return { token, ...last };
  }
  return { token, ...last };
}

const action = (token, runId, battleId, actionId, expected, act) =>
  post("/api/game/battle/action", {
    token, run_id: runId, battle_id: battleId, action_id: actionId,
    expected_state_version: expected, action: act,
  }, token);

async function driveToFinish(token, runId, battleId, firstVersion, firstSnapshot, maxSteps = 120) {
  let version = firstVersion;
  let snapshot = firstSnapshot;
  let last = null;
  let step = 0;
  while (step < maxSteps) {
    if (!snapshot || Number(snapshot.boss?.hp) <= 0 || Number(snapshot.hero?.hp) <= 0) break;
    let advanced = false;
    const hand = Array.isArray(snapshot.hand) ? [...new Set(snapshot.hand)] : [];
    for (const card of hand) {
      step += 1;
      const r = await action(token, runId, battleId, `${runId}-a${step}`, version, { type: "play", card });
      if (r.status === 200 && r.data?.ok) {
        version = r.data.state_version;
        snapshot = r.data.snapshot ?? snapshot;
        last = r.data;
        advanced = true;
        break;
      }
    }
    if (last?.status === "finished") break;
    if (!advanced) {
      step += 1;
      const r = await action(token, runId, battleId, `${runId}-a${step}`, version, { type: "end" });
      if (!(r.status === 200 && r.data?.ok)) return { ok: false, version, last, rejected: r.data };
      version = r.data.state_version;
      snapshot = r.data.snapshot ?? snapshot;
      last = r.data;
    }
    if (last?.status === "finished") break;
  }
  return { ok: last?.status === "finished", version, last };
}

const results = [];
function record(id, title, verdict, evidence, note = "") {
  results.push({ case: id, title, verdict, evidence, note });
  console.log(`\n[case ${id}] ${verdict} - ${title}`);
  console.log(JSON.stringify(evidence, null, 2));
  if (note) console.log(`note: ${note}`);
}

async function case1() {
  const uid = uidFor(1);
  const runId = `stg-${STAMP}-c1`;
  const battleId = `${runId}-b`;
  const started = await startBattle(uid, runId, battleId);
  if (started.status !== 200) return record(1, "concurrent actions on one expected_state_version", "FAIL", { start: { status: started.status, error: started.data?.error } });
  const v0 = started.data.battle.state_version;
  const [a, b] = await Promise.all([
    action(started.token, runId, battleId, `${runId}-a1`, v0, { type: "end" }),
    action(started.token, runId, battleId, `${runId}-a2`, v0, { type: "end" }),
  ]);
  const statuses = [a.status, b.status].sort((x, y) => x - y);
  const stale = [a, b].find((r) => r.status === 409);
  const rows = sql(`SELECT COUNT(*) AS n, MIN(state_version) AS min_v, MAX(state_version) AS max_v FROM game_battle_actions WHERE user_id = ${uid} AND battle_id = '${battleId}'`)[0];
  const battle = sql(`SELECT state_version, status FROM game_battles WHERE user_id = ${uid} AND battle_id = '${battleId}'`)[0];
  const ok = statuses[0] === 200 && statuses[1] === 409 && stale?.data?.error === "stale_state"
    && Number(rows.n) === 1 && Number(battle.state_version) === 1;
  record(1, "two actions with the same expected_state_version", ok ? "PASS" : "FAIL", {
    uid, battle_id: battleId,
    http: { first: a.status, second: b.status, winner_version: [a, b].find((r) => r.status === 200)?.data?.state_version, stale_error: stale?.data?.error },
    sql: { action_rows: rows, battle_state_version: battle?.state_version, battle_status: battle?.status },
  });
}

async function case2() {
  const uid = uidFor(2);
  const runId = `stg-${STAMP}-c2`;
  const battleId = `${runId}-b`;
  const started = await startBattle(uid, runId, battleId);
  if (started.status !== 200) return record(2, "same action_id + same action is idempotent", "FAIL", { start: { status: started.status, error: started.data?.error } });
  const v0 = started.data.battle.state_version;
  const act = { type: "end" };
  const first = await action(started.token, runId, battleId, `${runId}-a1`, v0, act);
  const retry = await action(started.token, runId, battleId, `${runId}-a1`, v0, act);
  const rows = sql(`SELECT COUNT(*) AS n FROM game_battle_actions WHERE user_id = ${uid} AND battle_id = '${battleId}'`)[0];
  const sameRolls = JSON.stringify(first.data?.rolls) === JSON.stringify(retry.data?.rolls) && Array.isArray(first.data?.rolls);
  const ok = first.status === 200 && retry.status === 200 && retry.data?.idempotent === true
    && first.data?.state_version === retry.data?.state_version && sameRolls && Number(rows.n) === 1;
  record(2, "same action_id + same action twice", ok ? "PASS" : "FAIL", {
    uid, battle_id: battleId,
    http: { first: first.status, retry: retry.status, first_version: first.data?.state_version, retry_version: retry.data?.state_version, retry_idempotent: retry.data?.idempotent, same_rolls: sameRolls, rolls_len: first.data?.rolls?.length },
    sql: { action_rows: rows.n },
  });
}

async function case3() {
  const uid = uidFor(3);
  const runId = `stg-${STAMP}-c3`;
  const battleId = `${runId}-b`;
  const started = await startBattle(uid, runId, battleId);
  if (started.status !== 200) return record(3, "same action_id + different action conflicts", "FAIL", { start: { status: started.status, error: started.data?.error } });
  const v0 = started.data.battle.state_version;
  const actionId = `${runId}-a1`;
  const first = await action(started.token, runId, battleId, actionId, v0, { type: "end" });
  const rollsBefore = sql(`SELECT rolls_json FROM game_battle_actions WHERE user_id = ${uid} AND battle_id = '${battleId}' AND action_id = '${actionId}'`)[0]?.rolls_json;
  const conflict = await action(started.token, runId, battleId, actionId, first.data?.state_version, { type: "play", card: started.data.battle.snapshot?.hand?.[0] });
  const rollsAfter = sql(`SELECT rolls_json FROM game_battle_actions WHERE user_id = ${uid} AND battle_id = '${battleId}' AND action_id = '${actionId}'`)[0]?.rolls_json;
  const battle = sql(`SELECT state_version FROM game_battles WHERE user_id = ${uid} AND battle_id = '${battleId}'`)[0];
  const rows = sql(`SELECT COUNT(*) AS n FROM game_battle_actions WHERE user_id = ${uid} AND battle_id = '${battleId}'`)[0];
  const ok = first.status === 200 && conflict.status === 409 && conflict.data?.error === "action_conflict"
    && rollsBefore === rollsAfter && Number(battle.state_version) === Number(first.data?.state_version) && Number(rows.n) === 1;
  record(3, "same action_id + different action", ok ? "PASS" : "FAIL", {
    uid, battle_id: battleId,
    http: { first: first.status, conflict: conflict.status, conflict_error: conflict.data?.error },
    sql: { battle_state_version: battle?.state_version, action_rows: rows.n, rolls_unchanged: rollsBefore === rollsAfter },
  });
}

async function case4() {
  const uid = uidFor(4);
  const runId = `stg-${STAMP}-c4`;
  const battleId = `${runId}-b`;
  const started = await startBattle(uid, runId, battleId);
  if (started.status !== 200) return record(4, "older window cannot overwrite newer snapshot", "FAIL", { start: { status: started.status, error: started.data?.error } });
  const v0 = started.data.battle.state_version;
  // Window A "reads" v0, window B commits v1 first, then A retries with v0.
  const windowB = await action(started.token, runId, battleId, `${runId}-b1`, v0, { type: "end" });
  const windowA = await action(started.token, runId, battleId, `${runId}-a1`, v0, { type: "end" });
  const battle = sql(`SELECT state_version, snapshot_json FROM game_battles WHERE user_id = ${uid} AND battle_id = '${battleId}'`)[0];
  const sameSnapshot = battle?.snapshot_json === JSON.stringify(windowB.data?.snapshot ?? null);
  const rows = sql(`SELECT COUNT(*) AS n FROM game_battle_actions WHERE user_id = ${uid} AND battle_id = '${battleId}'`)[0];

  // Second window starting a new battle retires the old session.
  const battle2 = `${runId}-b2`;
  const started2 = await startBattle(uid, runId, battle2);
  const oldWindow = await action(started.token, runId, battleId, `${runId}-old`, Number(windowB.data?.state_version), { type: "end" });
  const active = await get("/api/game/battle/active", started.token);

  const ok = windowB.status === 200 && windowA.status === 409 && windowA.data?.error === "stale_state"
    && sameSnapshot && Number(rows.n) === 1
    && started2.status === 200 && oldWindow.status === 410 && active.data?.battle?.battle_id === battle2;
  record(4, "two windows for one user", ok ? "PASS" : "FAIL", {
    uid, battle_id: battleId, second_battle_id: battle2,
    http: {
      newer_window: windowB.status, older_window_retry: windowA.status, older_window_error: windowA.data?.error,
      second_start: started2.status, action_on_retired: oldWindow.status, active_battle: active.data?.battle?.battle_id,
    },
    sql: { battle_state_version: battle?.state_version, action_rows: rows.n, snapshot_equals_newer: sameSnapshot },
  });
}

async function case5() {
  const uidA = uidFor(5);
  const uidB = uidFor(6);
  const runA = `stg-${STAMP}-c5a`;
  const runB = `stg-${STAMP}-c5b`;
  const battleA = `${runA}-b`;
  const battleB = `${runB}-b`;
  const a = await startBattle(uidA, runA, battleA);
  const b = await startBattle(uidB, runB, battleB);
  if (a.status !== 200 || b.status !== 200) return record(5, "two users, isolated battles", "FAIL", { start: { a: a.status, b: b.status, a_error: a.data?.error, b_error: b.data?.error } });
  const cardA = a.data.battle.snapshot?.hand?.[0];
  const cardB = b.data.battle.snapshot?.hand?.[0];
  const actA = await action(a.token, runA, battleA, `${runA}-a1`, a.data.battle.state_version, cardA ? { type: "play", card: cardA } : { type: "end" });
  const actB = await action(b.token, runB, battleB, `${runB}-a1`, b.data.battle.state_version, cardB ? { type: "play", card: cardB } : { type: "end" });
  const foreign = await get(`/api/game/battle/${battleA}`, b.token);
  const rowsA = sql(`SELECT COUNT(*) AS n FROM game_battle_actions WHERE user_id = ${uidA} AND battle_id = '${battleA}'`)[0];
  const rowsB = sql(`SELECT COUNT(*) AS n FROM game_battle_actions WHERE user_id = ${uidB} AND battle_id = '${battleB}'`)[0];
  const crossRows = sql(`SELECT COUNT(*) AS n FROM game_battle_actions WHERE battle_id = '${battleA}' AND user_id <> ${uidA}`)[0];
  const sameRolls = JSON.stringify(actA.data?.rolls) === JSON.stringify(actB.data?.rolls);
  const ok = actA.status === 200 && actB.status === 200 && !sameRolls
    && Number(rowsA.n) === 1 && Number(rowsB.n) === 1 && Number(crossRows.n) === 0 && foreign.status === 404;
  record(5, "two users in different battles", ok ? "PASS" : "FAIL", {
    uid_a: uidA, uid_b: uidB, battle_a: battleA, battle_b: battleB,
    http: { action_a: actA.status, action_b: actB.status, foreign_battle_fetch: foreign.status, rolls_differ: !sameRolls },
    sql: { actions_a: rowsA.n, actions_b: rowsB.n, cross_user_rows_for_a: crossRows.n },
  });
}

async function case6() {
  const uid = uidFor(7);
  const runId = `stg-${STAMP}-c6`;
  const battleId = `${runId}-b`;
  const started = await startBattle(uid, runId, battleId);
  if (started.status !== 200) return record(6, "two score submits, one reward claim", "FAIL", { start: { status: started.status, error: started.data?.error } });
  const driven = await driveToFinish(started.token, runId, battleId, started.data.battle.state_version, started.data.battle.snapshot);
  if (!driven.ok) return record(6, "two score submits, one reward claim", "BLOCKED", { reason: "could not finish the battle", version: driven.version, rejected: driven.rejected });

  const scoreBody = {
    token: started.token, run_id: runId, battle_id: battleId, mode: "story", stage: 1, difficulty: 0,
    won: driven.last?.winner === "hero", battle_won: driven.last?.winner === "hero",
    damage: driven.last?.damage, battle_damage: driven.last?.damage, score: 100,
  };
  const meta = () => sql(`SELECT xp, level, tugriki FROM player_meta WHERE user_id = ${uid}`)[0];
  const before = meta();
  const [s1, s2] = await Promise.all([
    post("/api/game/score", scoreBody, started.token),
    post("/api/game/score", scoreBody, started.token),
  ]);
  const afterConcurrent = meta();
  const s3 = await post("/api/game/score", scoreBody, started.token);
  const afterRetry = meta();
  const claims = sql(`SELECT COUNT(*) AS n FROM game_run_reward_claims WHERE user_id = ${uid}`)[0];
  const battleResults = sql(`SELECT COUNT(*) AS n, MAX(applied) AS applied FROM game_battle_results WHERE user_id = ${uid} AND battle_id = '${battleId}'`)[0];
  const rewarded = [s1, s2, s3].filter((r) => r.data?.meta_rewards).length;
  const stable = JSON.stringify(afterConcurrent) === JSON.stringify(afterRetry);
  const ok = Number(claims.n) === 1 && Number(battleResults.n) === 1 && stable && rewarded === 1
    && [s1, s2, s3].every((r) => r.status === 200 || r.status === 429);
  record(6, "two score/reward submits for one run", ok ? "PASS" : "FAIL", {
    uid, run_id: runId, battle_id: battleId,
    battle: { finished_version: driven.version, winner: driven.last?.winner, damage: driven.last?.damage, turns: driven.last?.turns },
    http: {
      concurrent: [s1.status, s2.status],
      retry: s3.status,
      accepted: [s1.data?.accepted, s2.data?.accepted, s3.data?.accepted],
      meta_rewards_returned: rewarded,
    },
    meta: { before, after_concurrent: afterConcurrent, after_retry: afterRetry },
    sql: { reward_claims: claims.n, battle_result_rows: battleResults.n, battle_result_applied: battleResults.applied },
  });
}

async function case7() {
  const uid = uidFor(8);
  const token = signToken(uid);
  const purchaseId = `stg-case-${STAMP}`;
  const open = (pid) => post("/api/game/shop/case/open", { token, banner_id: "standard", count: 1, purchase_id: pid }, token);
  const [r1, r2] = await Promise.all([open(purchaseId), open(purchaseId)]);
  const purchases = sql(`SELECT COUNT(*) AS n, MAX(status) AS status FROM game_shop_purchases WHERE user_id = ${uid} AND purchase_id = '${purchaseId}'`)[0];
  const metaAfter = sql(`SELECT tugriki, COALESCE(tugriki_paid,0) AS paid, json_extract(stats,'$.free_standard_cases') AS free_cases FROM player_meta WHERE user_id = ${uid}`)[0];
  const pity = sql(`SELECT pulls_since_rare, pulls_since_epic, pulls_since_leg FROM player_gacha_pity WHERE user_id = ${uid} AND banner_id = 'standard'`)[0];
  // No balance left: a different idempotency key must fail without going negative.
  const second = await open(`${purchaseId}-2`);
  const metaFinal = sql(`SELECT tugriki, COALESCE(tugriki_paid,0) AS paid FROM player_meta WHERE user_id = ${uid}`)[0];
  const ok = [r1.status, r2.status].includes(200)
    && Number(purchases.n) === 1 && String(purchases.status) === "completed"
    && Number(metaFinal.tugriki) >= 0 && Number(metaFinal.paid) >= 0
    && second.status !== 200;
  record(7, "two case pulls with one balance / idempotency key", ok ? "PASS" : "FAIL", {
    uid, purchase_id: purchaseId,
    http: {
      concurrent: [r1.status, r2.status],
      concurrent_errors: [r1.data?.error ?? null, r2.data?.error ?? null],
      second_purchase: second.status, second_error: second.data?.error ?? null,
    },
    sql: { purchase_rows: purchases.n, purchase_status: purchases.status, meta_after: metaAfter, meta_final: metaFinal, pity },
  });
}

async function main() {
  console.log(`staging: ${BASE}`);
  console.log(`stamp: ${STAMP} uid base: ${9_000_000 + SALT * 10}`);
  await case1();
  await case2();
  await case3();
  await case4();
  await case5();
  await case6();
  await case7();
  record(8, "refund delivered twice", "BLOCKED", { reason: "needs the bot worker's Telegram refund path; out of scope for the game worker harness" });
  record(9, "kill worker between refund and revoke", "BLOCKED", { reason: "needs worker fault injection / a deploy experiment on staging, not doable from an HTTP harness without touching deployment" });
  record(10, "inject failure between debit and grant", "BLOCKED", { reason: "needs fault injection inside the worker; no safe hook exists from outside" });
  console.log("\n=== SUMMARY ===");
  for (const r of results) console.log(`${r.case}. ${r.verdict} ${r.title}`);
}

main().catch((e) => {
  console.error("harness failed:", e);
  process.exitCode = 1;
});
