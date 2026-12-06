# D1 staging concurrency plan — PHASE 7.3

Status: **BLOCKED**. No staging database or staging credentials are configured in
the local environment. Do not run remote migrations for this plan without a
separate approval.

PHASE 7.4 re-check: `wrangler.jsonc` contains only the production `DB` binding
and no `env.staging` / `env.preview` block. No isolated staging D1 name, id or
credentials are present. Treat this document as instructions only.

## Goal

Prove the behaviour that the local `node:sqlite` shim cannot prove:

- one debit and one immutable result for repeated case `purchase_id`;
- no double grant when two Workers race on the same case;
- Camp remove and Camp transition commit as one unit;
- Trader relic roll and token debit commit as one unit;
- an old Worker cannot finish a purchase after another Worker reclaimed its
  lease;
- provisional raid rows never mint crowns or enter a verified leaderboard.

## Isolated staging setup

Use a dedicated D1 database and Worker, not production:

```powershell
# Run only after explicit approval and with staging credentials.
cd C:\Users\Rusla\poop-bot\telegram-poop-game
npm exec -- wrangler d1 create poop-game-staging
# Put the returned database_id into a staging wrangler config.
npm exec -- wrangler d1 migrations apply DB --remote
npm exec -- wrangler deploy --env staging
```

The repository's local development path remains `npm run dev` and
`npm run db:migrate:local`; no remote command is part of PHASE 7.3.

## Scenarios

1. **Case same id**: two parallel `POST /api/game/shop/case/open` with the same
   `purchase_id`. Assert exactly one balance debit, one `completed` row, same
   `result_json` in both 200 responses or one `case_busy` response.
2. **Case different ids**: enough balance for one case only. Assert the first id
   succeeds, the second fails, balance is non-negative.
3. **Case crash window**: inject a failure after claim and before the batch;
   restart the Worker; retry the same id. Assert one debit and one result.
4. **Lease takeover**: hold a `processing` row past 30 seconds, let a second
   Worker reclaim it, then let the first Worker submit. Assert the old lease
   generation cannot mutate the purchase or player state.
5. **Trader parallel**: two parallel `POST /api/game/endless/trader` for the
   same relic. Assert one token debit and one relic.
6. **Camp parallel**: two parallel `POST /api/game/endless/complete` with the
   same `transition_id`. Assert one node advance and one immutable deck result.
7. **Camp deck conflict**: one request advances the node, a second request uses
   the old `expected_version`. Assert `409 endless_state_conflict` and no deck
   mutation from the stale request.
8. **Endless battle claim**: two parallel `/run/start` calls on one active node
   with different battle ids. Assert exactly one 200, one 409, one active
   `game_battles` row, and no consumption of pending rage/cd effects.
9. **Endless claim crash**: create the battle row but skip `bindEndlessBattle`;
   retry the same id. Assert 200 and the node is bound. A different id must be
   rejected while that battle is active.
10. **Reload**: call `GET /api/game/endless/state`; assert deck, card levels,
    items and last event match the committed snapshot.
11. **Raid**: seed only `verification_status='unverified'` rows; assert
    `getRaidTop3Ids` returns no new crowns and leaderboard rows are
    `ranked:false`.

## Evidence to retain

- D1 database id, Worker version, migration list and timestamp.
- Exact HTTP statuses and response bodies for each parallel pair.
- `game_shop_purchases` rows with `status`, `lease_token`, `lease_generation`.
- `game_endless_runs` rows with `deck_json`, `items_json`, `last_event_json`,
  `state_version`.
- A second run after Worker restart.

Do not treat a passing local `node:sqlite` test as a substitute for this plan.
