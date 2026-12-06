# Overnight execution log

## 2026-12-04 — start

- Verified game repo workspace: branch `master`, HEAD `3a9d5f7`, dirty/untracked
  tree from PHASE 1–7.4 preserved. No reset/rebase/force-push.
- Verified bot repo separately; no new game schema in bot.
- Constraints: no production deploy, no remote migrations, no secrets/payments,
  no new packages, no npx, no test weakening.

## P0 — Endless battle integrity

Planned:

- DB-level claim of the single canonical battle id for an active Endless node.
- Concurrent/different battle ids must return 409 without consuming pending
  trader effects or changing combat state.
- Same battle id remains idempotent.
- Stale claim recovery when no active battle row exists.
- Regression tests for sequential, concurrent, same-id and different-id starts.

Files:

- `migrations/0024_endless_battle_claim.sql`
- `src/combat/endless.ts`
- `src/api/game.ts`
- `tests/endless-api.test.ts`

Status: DONE locally for claim + race tests.

Implemented:

- `0024_endless_battle_claim.sql`: `active_battle_claimed_at` + index.
- `claimEndlessBattle` CAS: one battle id per active node, same id
  idempotent, stale claim takeover only when no active battle row exists.
- `releaseEndlessBattleClaim` on `startBattle` failure.
- `startBattle` retirement excludes the current battle id, so two identical
  concurrent requests cannot abandon each other.
- Tests: one canonical id, concurrent different ids, concurrent identical ids,
  conflict does not mutate combat state, same-id recovery when battle exists but
  bind did not run.

Evidence: `tests/endless-api.test.ts` 23 tests passed; typecheck exit 0.

P0 ledger/resume added:

- Old finished battle cannot advance a newer node.
- Exhausted rage survives `/battle/active` and same-id `/run/start`; forged
  setup rage 100 is ignored; a second battle id gets 409.
- Same-id recovery with an unbound active battle row.
- Stale claim takeover after 60s when no active battle row exists.
- Conflict does not mutate pending combat state.
- Removed the redundant pre-claim TypeScript conflict check so stale claims can
  be recovered by the DB claim.

Remaining P0: cd_reset/cooldown E2E after an actual cooldown use is only covered
at simulator/setup level, not a full browser scenario.

## P1 — regression sweep and test integrity

- Fixed a false-positive case test: duplicate starter cards are returned as
  `upgrade`, so `player_cards` count does not necessarily change. The test now
  asserts reward status `new|upgrade` and total card-level progress.
- Full game suite: 31 files / 343 tests passed.
- Migration check: 0001–0024 OK locally (0024 included).
- Completion matrix created: `docs/COMPLETION_MATRIX.md`.
- No production deploy, remote migration, secrets or payments.

## Current safe stopping point

P0 is closed locally. P1/P2 remain PARTIAL or BLOCKED as listed in
`docs/COMPLETION_MATRIX.md`; the project is not a production release candidate
without staging D1 and physical Telegram WebView.

