# D1 staging concurrency results (PHASE 4)

Executed against the **staging** deployment only:

- Worker: `https://telegram-poop-game-staging.klaksivex.workers.dev`
- D1: `telegram-poop-bot-staging` (remote, `--env staging`; 28 migrations applied, `d1_migrations.applied = 28`)
- Harness: `node scripts/staging-concurrency.mjs` (plain `fetch` + `node:crypto` tokens signed exactly like `src/lib/token.ts`; SQL evidence read with the already-installed wrangler CLI against staging only)
- Run stamp: `mxtis7jw`; test users are fresh numeric uids (`9955480` base) created by the staging worker itself.
- No deploy, no `wrangler.jsonc` change, no production worker/D1 access, `PAYMENTS_ENABLED=false` on staging.

| # | Case | Verdict | Evidence |
|---|------|---------|----------|
| 1 | Two actions with the same `expected_state_version` | **PASS** | HTTP `200` + `409 stale_state`; winner `state_version=1`; `game_battle_actions` rows for the battle = 1 (min/max version 1); `game_battles.state_version=1` |
| 2 | Same `action_id` + same action twice | **PASS** | Both `200`; both `state_version=1`; retry `idempotent=true`; identical 256-roll vector; action rows = 1 |
| 3 | Same `action_id` + different action | **PASS** | First `200`; conflict `409 action_conflict`; battle version unchanged (1); action rows = 1; stored `rolls_json` unchanged |
| 4 | Two windows for one user | **PASS** | Newer window `200` (v1); older-window retry `409 stale_state`; `snapshot_json` still equals the newer window's snapshot; rows = 1. Second window starting a new battle: old battle action `410 battle_finished`, `/battle/active` = new battle |
| 5 | Two users in different battles | **PASS** | Both actions `200`; RNG roll vectors differ; action rows per battle = 1/1; zero cross-user rows; user B fetching user A's battle gets `404` |
| 6 | Two score/reward submits for one run | **PASS** | Battle finished (winner hero, damage 52, v7). Concurrent score: `200` + `429 score_busy`; retry `200` with `meta_rewards=null`. `meta_rewards` returned once. `player_meta`: xp `0→129`, tugriki `0→11`, unchanged after retry. `game_run_reward_claims` rows = 1; `game_battle_results` rows = 1 (`applied=2`) |
| 7 | Two case pulls with the same balance / idempotency key | **PASS** | Concurrent opens (`purchase_id=stg-case-mxtis7jw`): `200` + `400 "Кейс уже открывается"`. `game_shop_purchases` rows = 1, status `completed`; free case consumed once (`free_standard_cases 1→0`); pity counters advanced once (`pulls_since_* = 1`); balance `tugriki=0`, `tugriki_paid=0` (never negative). A second purchase id with no balance: `400 "Не хватает 120 заработанных Тугриков"`, balance stays 0 |
| 8 | Refund delivered twice | **BLOCKED** | Needs the bot worker's Telegram refund path; not reachable from the game-worker HTTP harness |
| 9 | Kill worker between refund and revoke | **BLOCKED** | Needs worker fault injection / deployment experiment on staging, which is outside the allowed scope (no deploy) |
| 10 | Inject failure between debit and grant | **BLOCKED** | Needs fault injection inside the worker; no safe external hook exists |

## Per-case detail

### 1. Concurrent action claims one version

- uid `9955481`, battle `stg-mxtis7jw-c1-b`, `expected_state_version=0`, two simultaneous `POST /api/game/battle/action` with different `action_id`s.
- Result: one `200` (`state_version=1`), one `409 {"error":"stale_state"}`.
- SQL: `SELECT COUNT(*), MIN(state_version), MAX(state_version) FROM game_battle_actions WHERE user_id=9955481 AND battle_id='stg-mxtis7jw-c1-b'` → `1, 1, 1`; battle row `state_version=1, status=active`.

### 2. Idempotent retry

- uid `9955482`, battle `stg-mxtis7jw-c2-b`.
- First call `200` (`idempotent=false`, v1, 256 rolls); identical retry `200` (`idempotent=true`, v1, identical rolls). Action rows = 1.

### 3. Action id conflict

- uid `9955483`, battle `stg-mxtis7jw-c3-b`.
- First call `200` (`{type:"end"}`, v1); same `action_id` with `{type:"play"}` → `409 action_conflict`.
- Battle stayed at `state_version=1`; action rows = 1; `rolls_json` before == after (no RNG advance).

### 4. Two windows, no overwrite

- uid `9955484`, battle `stg-mxtis7jw-c4-b`.
- Window B committed v1 first; window A retried with `expected_state_version=0` → `409 stale_state`. Stored `snapshot_json` equals window B's returned snapshot.
- Starting `stg-mxtis7jw-c4-b2` retired the old session: action on `c4-b` → `410 battle_finished`; `/api/game/battle/active` returns `c4-b2`.

### 5. Per-battle isolation

- uid `9955485` battle `stg-mxtis7jw-c5a-b`; uid `9955486` battle `stg-mxtis7jw-c5b-b`.
- Both first actions `200`; roll vectors differ (HMAC keyed by battle id). Action rows 1/1; `SELECT COUNT(*) FROM game_battle_actions WHERE battle_id='...c5a-b' AND user_id<>9955485` → `0`; cross-user GET of the battle → `404`.

### 6. One reward claim per run

- uid `9955487`, run `stg-mxtis7jw-c6`, battle `stg-mxtis7jw-c6-b`, driven to `finished` (winner hero, v7, damage 52).
- Two concurrent `POST /api/game/score`: `200` and `429 score_busy`; sequential retry `200` (`accepted=true`, `meta_rewards=null`). Only the first response carried `meta_rewards`.
- `player_meta`: before `{xp:0, level:1, tugriki:0}` → after `{xp:129, level:1, tugriki:11}` → after retry identical.
- `game_run_reward_claims` rows = 1; `game_battle_results` rows for the battle = 1 with `applied=2`.

### 7. Shop idempotency / no negative balance

- uid `9955488` (fresh profile: one free standard case), `purchase_id=stg-case-mxtis7jw`, `banner_id=standard`, `count=1`.
- Two concurrent opens: `200` (granted) and `400 "Кейс уже открывается"`.
- SQL: one `game_shop_purchases` row, status `completed`; `player_meta.tugriki=0`, `tugriki_paid=0`; `free_standard_cases 1→0`; `player_gacha_pity` for `standard` advanced by exactly one pull (`pulls_since_rare/epic/leg = 1`).
- Retry with a new purchase id and no balance: `400 "Не хватает 120 заработанных Тугриков"`, `tugriki` stays `0`.

## Blocked cases

8, 9 and 10 depend on the bot worker (Telegram refunds) or on injecting crashes inside the game worker. They cannot be executed from an external HTTP harness without deploying or fault-injecting the staging worker, which this task explicitly forbids.
