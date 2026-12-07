import type { Env } from "../env";
import { all, batch, first, run, stmt } from "../db/client";
import { COMBAT_PROTOCOL_VERSION, COMBAT_SIM_VERSION, combatConfigTag, hashCombatValue } from "./protocol";
import { simulateBattle, type CombatAction, type CombatResult, type CombatSetup, type CombatSnapshot } from "./sim";
import { scoreVerifiedBattle, type VerifiedBattleScore } from "./scoring";
import { validateCombatSetup, type TrustedEncounter } from "./trust";

const MAX_ROLLS = 256;
const MAX_ACTIONS = 300;
const BATTLE_RETENTION_NOTE = "battle rows are retained until the account is deleted";

export interface BattleContext {
  userId: number;
  battleId: string;
  runId: string;
  mode: string;
  stage: number;
  difficulty: number;
  hero: string;
  wave?: number;
  endlessWave?: number;
  endlessNode?: number;
  endlessCycle?: number;
}

interface BattleRow {
  user_id: number;
  battle_id: string;
  run_id: string;
  mode: string;
  stage: number;
  difficulty: number;
  hero: string;
  setup_json: string;
  rng_seed: string;
  state_version: number;
  status: string;
  winner: string;
  damage: number;
  turns: number;
  snapshot_json: string;
  result_json: string;
  wave: number;
  endless_wave: number;
  endless_node: number;
  endless_cycle: number;
  enemy_kind: string;
  encounter_id: string;
  protocol_version: number;
  simulator_version: number;
  config_tag: string;
  rng_counter: number;
  finished_at: string;
}

interface ActionRow {
  action_id: string;
  state_version: number;
  expected_version: number;
  action_json: string;
  payload_hash: string;
  rolls_json: string;
  result_json: string;
  snapshot_json: string;
  status: string;
  winner: string;
  damage: number;
  turns: number;
}

export interface PublicBattle {
  battle_id: string;
  run_id: string;
  mode: string;
  stage: number;
  difficulty: number;
  hero: string;
  wave: number;
  endless_wave: number;
  endless_node: number;
  endless_cycle: number;
  enemy_kind: string;
  encounter_id: string;
  state_version: number;
  status: string;
  winner: string;
  damage: number;
  turns: number;
  protocol_version: number;
  simulator_version: number;
  config_tag: string;
  finished_at: string;
  setup: CombatSetup;
  snapshot: CombatSnapshot | null;
  actions?: Array<Record<string, unknown>>;
}

export interface FinishedBattleOutcome {
  battle: PublicBattle;
  result: CombatResult;
  encounter: TrustedEncounter;
  scored: VerifiedBattleScore;
}

export interface BattleActionOutcome {
  ok: boolean;
  error?: string;
  battle_id?: string;
  action_id?: string;
  state_version?: number;
  expected_state_version?: number;
  idempotent?: boolean;
  rolls?: number[];
  snapshot?: CombatSnapshot | null;
  status?: string;
  winner?: string;
  turns?: number;
  damage?: number;
  supported?: boolean;
  reason?: string;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function randomSeedHex(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function boundedNumber(value: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Run-transient values are not authoritative. Keep only the bounded, starting
 * part of the client state; charge/ult carry-over is re-derived by the sim.
 * The risk-reward buff is a deliberate start-of-battle exception: it is capped
 * to its single advertised value (+15% for 2 turns), never unlimited. */
export function sanitizeStartSetup(setup: CombatSetup): CombatSetup {
  const hero = setup.hero || {} as CombatSetup["hero"];
  const boss = setup.boss || {} as CombatSetup["boss"];
  const summon = (raw: any): any => {
    const hp = boundedNumber(raw?.hp, 0, 10_000);
    return {
      ...raw,
      atk: boundedNumber(raw?.atk, 0, 100),
      hp,
      max_hp: boundedNumber(raw?.max_hp, hp, 10_000),
      value: boundedNumber(raw?.value, 0, 100),
      deathrattle_dmg: boundedNumber(raw?.deathrattle_dmg, 0, 100),
    };
  };
  return {
    ...setup,
    seed: 0,
    hero: {
      ...hero,
      block: boundedNumber(hero.block, 0, 100),
      rage: boundedNumber(hero.rage, 0, 100),
      combo: boundedNumber(hero.combo, 0, 10),
      crit_next: boundedNumber(hero.crit_next, 0, 1),
      crit_buff_turns: boundedNumber(hero.crit_buff_turns, 0, 20),
      crit_buff_pct: boundedNumber(hero.crit_buff_pct, 0, 1),
      crit_chance_bonus: boundedNumber(hero.crit_chance_bonus, 0, 0.5),
      crit_dmg_bonus: boundedNumber(hero.crit_dmg_bonus, 0, 2),
      atk_transfer: 0,
      skip_enemy_turn: 0,
      hero_dmg_buff_pct: boundedNumber(hero.hero_dmg_buff_pct, 0, 0.15),
      hero_dmg_buff_turns: boundedNumber(hero.hero_dmg_buff_turns, 0, 2),
      pohuism: 0,
      energy: boundedNumber(hero.energy, 0, 20),
    },
    boss: {
      ...boss,
      block: boundedNumber(boss.block, 0, 100_000),
      atk_bonus: boundedNumber(boss.atk_bonus, -50, 50),
      temp_atk_bonus: boundedNumber(boss.temp_atk_bonus, -50, 50),
      stun_resist: boundedNumber(boss.stun_resist, 0, 1),
    },
    enemy_summons: Array.isArray(setup.enemy_summons) ? setup.enemy_summons.slice(0, 2).map(summon) : [],
    start_summons: Array.isArray(setup.start_summons) ? setup.start_summons.slice(0, 2).map(summon) : [],
    cooldowns: Object.fromEntries(
      Object.entries(setup.cooldowns || {})
        .map(([id, value]) => [String(id).slice(0, 64), boundedNumber(value, 0, 20)])
        .filter(([, value]) => Number(value) > 0),
    ) as Record<string, number>,
    ally_cd: Object.fromEntries(
      Object.entries(setup.ally_cd || {})
        .map(([id, value]) => [String(id).slice(0, 64), boundedNumber(value, 0, 20)])
        .filter(([, value]) => Number(value) > 0),
    ) as Record<string, number>,
  };
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(new ArrayBuffer(Math.floor(hex.length / 2)));
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}

/**
 * Deterministically derives one action's random vector from a secret 32-byte
 * seed, the battle id and the action version. The seed never reaches the client.
 * A separate battle id isolates streams; a version isolates consecutive actions.
 */
export async function battleRolls(seedHex: string, battleId: string, version: number): Promise<number[]> {
  if (!seedHex || !globalThis.crypto?.subtle) return [];
  const keyBytes = hexBytes(seedHex);
  if (keyBytes.length < 16) return [];
  const key = await crypto.subtle.importKey("raw", keyBytes.buffer as ArrayBuffer, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const rolls: number[] = [];
  for (let chunk = 0; chunk < MAX_ROLLS / 8; chunk += 1) {
    const data = new TextEncoder().encode(`battle:${battleId}:${version}:${chunk}`);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
    const view = new DataView(sig.buffer, sig.byteOffset, sig.byteLength);
    for (let i = 0; i + 4 <= sig.byteLength && rolls.length < MAX_ROLLS; i += 4) {
      rolls.push(view.getUint32(i, false) / 0x100000000);
    }
  }
  return rolls;
}

function publicBattle(row: BattleRow, includeActions: Array<Record<string, unknown>> = []): PublicBattle {
  return {
    battle_id: row.battle_id,
    run_id: row.run_id,
    mode: row.mode,
    stage: Number(row.stage),
    difficulty: Number(row.difficulty),
    hero: row.hero,
    wave: Number(row.wave) || 0,
    endless_wave: Number(row.endless_wave) || 0,
    endless_node: Number(row.endless_node) || 0,
    endless_cycle: Number(row.endless_cycle) || 0,
    enemy_kind: row.enemy_kind || "",
    encounter_id: row.encounter_id || "",
    state_version: Number(row.state_version),
    status: row.status,
    winner: row.winner,
    damage: Number(row.damage),
    turns: Number(row.turns),
    protocol_version: Number(row.protocol_version) || 0,
    simulator_version: Number(row.simulator_version) || 0,
    config_tag: row.config_tag || "",
    finished_at: row.finished_at || "",
    setup: parseJson<CombatSetup>(row.setup_json, {} as CombatSetup),
    snapshot: parseJson<CombatSnapshot | null>(row.snapshot_json, null),
    ...(includeActions.length ? { actions: includeActions } : {}),
  };
}

const BATTLE_COLUMNS = `user_id, battle_id, run_id, mode, stage, difficulty, hero, setup_json, rng_seed,
  state_version, status, winner, damage, turns, snapshot_json, result_json, wave, endless_wave,
  endless_node, endless_cycle, enemy_kind, encounter_id, protocol_version, simulator_version,
  config_tag, rng_counter, finished_at`;

const ACTION_COLUMNS = `action_id, state_version, expected_version, action_json, payload_hash,
  rolls_json, result_json, snapshot_json, status, winner, damage, turns`;

async function getBattleRow(env: Env, userId: number, battleId: string): Promise<BattleRow | null> {
  return first<BattleRow>(
    env,
    `SELECT ${BATTLE_COLUMNS} FROM game_battles WHERE user_id = ? AND battle_id = ?`,
    userId,
    battleId,
  );
}

export async function getActiveBattle(env: Env, userId: number): Promise<PublicBattle | null> {
  const row = await first<BattleRow>(
    env,
    `SELECT ${BATTLE_COLUMNS} FROM game_battles
      WHERE user_id = ? AND status = 'active'
        AND protocol_version = ? AND simulator_version = ?
      ORDER BY updated_at DESC LIMIT 1`,
    userId,
    COMBAT_PROTOCOL_VERSION,
    COMBAT_SIM_VERSION,
  );
  return row ? publicBattle(row) : null;
}

export async function getBattle(env: Env, userId: number, battleId: string, includeActions = false): Promise<PublicBattle | null> {
  const row = await getBattleRow(env, userId, battleId);
  if (!row) return null;
  const actions = includeActions ? await getBattleActionLog(env, userId, battleId) : [];
  return publicBattle(row, actions);
}

export async function startBattle(
  env: Env,
  ctx: BattleContext,
  setup: CombatSetup,
): Promise<{ ok: true; battle: PublicBattle; created: boolean } | { ok: false; error: string }> {
  const existing = await getBattleRow(env, ctx.userId, ctx.battleId);
  if (existing) {
    if (existing.run_id !== ctx.runId) return { ok: false, error: "battle_run_mismatch" };
    return { ok: true, battle: publicBattle(existing), created: false };
  }

  const trusted = await validateCombatSetup(env, setup, ctx);
  if (!trusted.ok) return { ok: false, error: trusted.reason };
  // A new action session starts at the beginning of an encounter. A shortened
  // boss bar here would let a client start every fight at 1 HP.
  if (Number(setup.boss.hp) !== Number(setup.boss.max_hp)) return { ok: false, error: "boss_not_full" };
  const seed = randomSeedHex();
  const safeSetup = sanitizeStartSetup(setup);
  // Server-authoritative shuffle & opening hand deal from server seed.
  let s = parseInt(seed.slice(0, 8), 16) >>> 0 || 1;
  const nextRand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  const shuffled = [...safeSetup.deck];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const handCount = Math.min(shuffled.length, 4);
  safeSetup.hand = shuffled.slice(0, handCount);
  safeSetup.draw_pile = shuffled.slice(handCount);
  safeSetup.discard_pile = [];
  const initial = simulateBattle(safeSetup, [], { difficulty: ctx.difficulty });
  const encounter = trusted.encounter;
  const enemyKind = ctx.mode === "endless" ? "endless" : encounter.kind;

  // A user can have only one live action session. Starting a new encounter
  // retires the previous unfinished session instead of making resume ambiguous.
  await run(
    env,
    `UPDATE game_battles SET status = 'abandoned', updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND status = 'active' AND battle_id <> ?`,
    ctx.userId,
    ctx.battleId,
  );
  const inserted = await run(
    env,
    `INSERT INTO game_battles
       (user_id, battle_id, run_id, mode, stage, difficulty, hero, setup_json, rng_seed,
        state_version, status, snapshot_json, result_json, wave, endless_wave, endless_node,
        endless_cycle, enemy_kind, encounter_id, protocol_version, simulator_version, config_tag, rng_counter)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(user_id, battle_id) DO NOTHING`,
    ctx.userId,
    ctx.battleId,
    ctx.runId,
    ctx.mode,
    ctx.stage,
    ctx.difficulty,
    ctx.hero,
    JSON.stringify(safeSetup),
    seed,
    JSON.stringify(initial.snapshot ?? null),
    JSON.stringify({ winner: "none", turns: 0, damage: 0 }),
    Math.max(0, Math.trunc(ctx.wave || 0)),
    Math.max(0, Math.trunc(ctx.endlessWave || 0)),
    Math.max(0, Math.trunc(ctx.endlessNode || 0)),
    Math.max(0, Math.trunc(ctx.endlessCycle || 0)),
    enemyKind,
    encounter.id,
    COMBAT_PROTOCOL_VERSION,
    COMBAT_SIM_VERSION,
    combatConfigTag(),
  );
  if (inserted <= 0) {
    const raced = await getBattleRow(env, ctx.userId, ctx.battleId);
    return raced ? { ok: true, battle: publicBattle(raced), created: false } : { ok: false, error: "battle_insert_failed" };
  }
  const row = await getBattleRow(env, ctx.userId, ctx.battleId);
  return row ? { ok: true, battle: publicBattle(row), created: true } : { ok: false, error: "battle_insert_failed" };
}

function actionView(row: ActionRow): BattleActionOutcome {
  return {
    ok: true,
    action_id: row.action_id,
    state_version: Number(row.state_version),
    expected_state_version: Number(row.expected_version),
    idempotent: true,
    rolls: parseJson<number[]>(row.rolls_json, []),
    snapshot: parseJson<CombatSnapshot | null>(row.snapshot_json, null),
    status: row.status || "active",
    winner: row.winner || "none",
    damage: Number(row.damage) || 0,
    turns: Number(row.turns) || 0,
  };
}

export async function submitBattleAction(
  env: Env,
  args: {
    userId: number;
    battleId: string;
    runId: string;
    actionId: string;
    expectedVersion: number;
    action: CombatAction;
  },
): Promise<BattleActionOutcome> {
  const battle = await getBattleRow(env, args.userId, args.battleId);
  if (!battle) return { ok: false, error: "battle_not_found" };
  if (battle.run_id !== args.runId) return { ok: false, error: "run_mismatch" };
  if (Number(battle.protocol_version) !== COMBAT_PROTOCOL_VERSION
    || Number(battle.simulator_version) !== COMBAT_SIM_VERSION) {
    return { ok: false, error: "battle_version_mismatch" };
  }
  const actionId = String(args.actionId || "").slice(0, 96);
  if (!actionId) return { ok: false, error: "bad_action_id" };
  const actionJson = JSON.stringify(args.action);
  const payloadHash = hashCombatValue(args.action);
  const expected = Math.max(0, Math.trunc(args.expectedVersion));
  const existing = await first<ActionRow>(
    env,
    `SELECT ${ACTION_COLUMNS} FROM game_battle_actions
      WHERE user_id = ? AND battle_id = ? AND action_id = ?`,
    args.userId,
    args.battleId,
    actionId,
  );
  if (existing) {
    if (existing.payload_hash !== payloadHash || existing.action_json !== actionJson) {
      return { ok: false, error: "action_conflict" };
    }
    if (Number(existing.expected_version) !== expected) {
      return { ok: false, error: "action_conflict" };
    }
    return { ...actionView(existing), battle_id: args.battleId };
  }
  if (battle.status !== "active") {
    return { ok: false, error: "battle_finished", state_version: Number(battle.state_version), winner: battle.winner };
  }
  if (Number(battle.state_version) !== expected) {
    return { ok: false, error: "stale_state", state_version: Number(battle.state_version) };
  }

  const prior = await all<ActionRow>(
    env,
    `SELECT ${ACTION_COLUMNS} FROM game_battle_actions
      WHERE user_id = ? AND battle_id = ? ORDER BY state_version ASC`,
    args.userId,
    args.battleId,
  );
  if (prior.length >= MAX_ACTIONS) return { ok: false, error: "too_many_actions" };
  const newVersion = expected + 1;
  const rolls = await battleRolls(battle.rng_seed, args.battleId, newVersion);
  if (!rolls.length) return { ok: false, error: "rng_unavailable" };
  if (prior.some((row) => !parseJson<number[]>(row.rolls_json, []).length)) {
    return { ok: false, error: "rng_unavailable" };
  }
  const records = prior.map((row) => ({
    action: parseJson<CombatAction>(row.action_json, { type: "end" }),
    rolls: parseJson<number[]>(row.rolls_json, []),
    has_rolls: true,
  }));
  records.push({ action: args.action, rolls, has_rolls: true });
  const result: CombatResult = simulateBattle(parseJson<CombatSetup>(battle.setup_json, {} as CombatSetup), records, {
    difficulty: Number(battle.difficulty),
  });
  if (!result.supported && result.reason !== "battle_not_finished") {
    return { ok: false, error: result.reason || "action_rejected" };
  }
  const status = result.supported ? "finished" : "active";
  const winner = result.winner;
  const resultJson = JSON.stringify({
    winner,
    turns: result.turns,
    damage: result.damage,
    supported: result.supported,
  });
  const snapshotJson = JSON.stringify(result.snapshot ?? null);
  const finishedAt = status === "finished" ? new Date().toISOString() : "";

  try {
    await batch(env, [
      stmt(
        env,
        `INSERT INTO game_battle_actions
           (user_id, battle_id, action_id, state_version, expected_version, action_json,
            payload_hash, rolls_json, result_json, snapshot_json, status, winner, damage, turns)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM game_battles
             WHERE user_id = ? AND battle_id = ? AND state_version = ? AND status = 'active'
          )`,
        args.userId,
        args.battleId,
        actionId,
        newVersion,
        expected,
        actionJson,
        payloadHash,
        JSON.stringify(rolls),
        resultJson,
        snapshotJson,
        status,
        winner,
        result.damage,
        result.turns,
        args.userId,
        args.battleId,
        expected,
      ),
      stmt(
        env,
        `UPDATE game_battles
            SET state_version = ?, status = ?, winner = ?, damage = ?, turns = ?,
                snapshot_json = ?, result_json = ?, rng_counter = ?,
                finished_at = CASE WHEN ? = 'finished' THEN CURRENT_TIMESTAMP ELSE finished_at END,
                updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ? AND battle_id = ? AND state_version = ? AND status = 'active'`,
        newVersion,
        status,
        winner,
        result.damage,
        result.turns,
        snapshotJson,
        resultJson,
        newVersion,
        status,
        args.userId,
        args.battleId,
        expected,
      ),
    ]);
  } catch (e) {
    const raced = await first<ActionRow>(
      env,
      `SELECT ${ACTION_COLUMNS} FROM game_battle_actions
        WHERE user_id = ? AND battle_id = ? AND action_id = ?`,
      args.userId,
      args.battleId,
      actionId,
    );
    if (raced?.payload_hash === payloadHash) return { ...actionView(raced), battle_id: args.battleId };
    const current = await getBattleRow(env, args.userId, args.battleId);
    if (current && Number(current.state_version) !== expected) {
      return { ok: false, error: "stale_state", state_version: Number(current.state_version) };
    }
    console.error("battle action:", e);
    return { ok: false, error: "action_failed" };
  }

  const saved = await first<ActionRow>(
    env,
    `SELECT ${ACTION_COLUMNS} FROM game_battle_actions
      WHERE user_id = ? AND battle_id = ? AND action_id = ?`,
    args.userId,
    args.battleId,
    actionId,
  );
  const current = await getBattleRow(env, args.userId, args.battleId);
  if (!saved || Number(current?.state_version) !== newVersion) {
    if (current && Number(current.state_version) !== expected) {
      return { ok: false, error: "stale_state", state_version: Number(current.state_version) };
    }
    return { ok: false, error: "action_failed" };
  }
  return {
    ok: true,
    battle_id: args.battleId,
    action_id: actionId,
    state_version: newVersion,
    expected_state_version: expected,
    idempotent: false,
    rolls,
    snapshot: result.snapshot ?? null,
    status,
    winner,
    turns: result.turns,
    damage: result.damage,
    supported: result.supported,
    ...(result.supported ? {} : { reason: result.reason }),
  };
}

export async function getBattleActionLog(env: Env, userId: number, battleId: string): Promise<Array<Record<string, unknown>>> {
  return all<Record<string, unknown>>(
    env,
    `SELECT action_id, state_version, expected_version, action_json, payload_hash,
            rolls_json, status, winner, damage, turns, created_at
       FROM game_battle_actions WHERE user_id = ? AND battle_id = ? ORDER BY state_version ASC`,
    userId,
    battleId,
  );
}

export async function replayBattle(
  env: Env,
  userId: number,
  battleId: string,
): Promise<{ battle: PublicBattle; result: CombatResult; actions: Array<Record<string, unknown>> } | null> {
  const row = await getBattleRow(env, userId, battleId);
  if (!row) return null;
  const rows = await all<ActionRow>(
    env,
    `SELECT ${ACTION_COLUMNS} FROM game_battle_actions
      WHERE user_id = ? AND battle_id = ? ORDER BY state_version ASC`,
    userId,
    battleId,
  );
  if (rows.some((action) => !parseJson<number[]>(action.rolls_json, []).length)) return null;
  const records = rows.map((action) => ({
    action: parseJson<CombatAction>(action.action_json, { type: "end" }),
    rolls: parseJson<number[]>(action.rolls_json, []),
    has_rolls: true,
  }));
  const result = simulateBattle(parseJson<CombatSetup>(row.setup_json, {} as CombatSetup), records, {
    difficulty: Number(row.difficulty),
  });
  const actions = rows.map((action) => ({
    action_id: action.action_id,
    state_version: Number(action.state_version),
    action: parseJson<CombatAction>(action.action_json, { type: "end" }),
    status: action.status,
    winner: action.winner,
    damage: Number(action.damage),
    turns: Number(action.turns),
  }));
  return { battle: publicBattle(row, actions), result, actions };
}

/**
 * The score route trusts this function only: a battle is finished by the
 * server action API and replayed from stored action rows. No client result
 * fields participate.
 */
export async function getFinishedBattleOutcome(
  env: Env,
  userId: number,
  battleId: string,
): Promise<FinishedBattleOutcome | null> {
  const row = await getBattleRow(env, userId, battleId);
  if (!row || row.status !== "finished") return null;
  if (Number(row.protocol_version) !== COMBAT_PROTOCOL_VERSION
    || Number(row.simulator_version) !== COMBAT_SIM_VERSION) return null;
  const replay = await replayBattle(env, userId, battleId);
  if (!replay?.result.supported) return null;
  const setup = parseJson<CombatSetup>(row.setup_json, {} as CombatSetup);
  const kind = row.enemy_kind === "creep" || row.enemy_kind === "elite" || row.enemy_kind === "endless"
    ? row.enemy_kind
    : "boss";
  const encounter: TrustedEncounter = {
    id: row.encounter_id || String(setup.boss?.id || ""),
    kind,
    stage: Number(row.stage),
  };
  const scored = scoreVerifiedBattle(
    row.mode,
    Number(row.stage),
    encounter,
    setup,
    replay.result,
    Number(row.endless_wave) || 0,
  );
  return { battle: replay.battle, result: replay.result, encounter, scored };
}

// Kept internal for diagnostics only; never call from an HTTP route.
export async function getBattleSeed(env: Env, userId: number, battleId: string): Promise<string> {
  const row = await getBattleRow(env, userId, battleId);
  return row?.rng_seed || "";
}

export const BATTLE_RETENTION = BATTLE_RETENTION_NOTE;
