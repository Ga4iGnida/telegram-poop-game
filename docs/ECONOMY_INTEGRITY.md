# Economy integrity — cases and daily shop

Last updated: 2026-12-05. Scope: durable purchases in `game_shop_purchases`.
This document describes what is tested and what is not.

## Case purchase lifecycle

`openCaseBanner` creates one row keyed by `(user_id, purchase_id)` before any
effect:

| State | Meaning |
|---|---|
| `pending` | row exists, no debit/grant applied |
| `processing` | one request claimed the row; effects are being prepared |
| `completed` | debit, pity, grants and the immutable `result_json` committed |
| `failed` | reserved terminal state; a new purchase id is required if encountered |

A repeated request with a completed `purchase_id` returns the stored result and
does not debit or grant again. A `processing` row is reclaimed only after 30
seconds, so two live requests cannot both apply the purchase. A failed batch
returns the row to `pending`; retrying the same id is safe.

The debit, free-case decrement, pity CAS, card grants, `cases_opened` counter and
the completed result row are sent as one D1 batch. A crash before the batch
leaves a pending row with no charge; a crash after it leaves a completed,
replayable result. Random case rewards may consume only earned Tugriki
(`tugriki - tugriki_paid`), never Stars-purchased balance.

The client keeps `purchase_id` on the button when the request fails, so a user
retry asks for the same immutable result rather than paying twice.

## Daily shop

`buyDailyShopSlot` already uses the same table with a stable id
`daily:<date>:<reroll>:<slot>:<card>`, a `processing` claim, a balance-guarded
batch and stored `result_json`. It was re-audited in PHASE 7.2; no code change
was needed. The existing `db-shop` tests cover repeats, unaffordable purchases
and concurrent claims.

## Endless canonical snapshot (PHASE 7.3)

`game_endless_runs` now stores `deck_json`, `deck_levels_json`, `items_json` and
`last_event_json`. The snapshot is derived from the server-owned `player_decks`
row plus server config/owned cards at run start; it is not accepted from the
client. Later deck edits do not mutate an active run.

- Camp remove selects the weakest non-unique, non-legendary card on the server
  and removes it in the same batch that advances the route. `state_version` is
  the CAS guard; `transition_id` is the durable replay key.
- Trader relic rolls use the hidden per-run HMAC seed and counter. The chosen
  item is written to `items_json`, the token debit and node `bought` list are
  committed in one batch, and a retry returns the same item and price.
- `/run/start` replaces the client's Endless deck, levels and items with the
  run snapshot before combat setup validation. A forged card or relic therefore
  cannot enter a server battle. Card/ally cooldowns and hero rage also come from
  `combat_state_json`, not from the submitted setup.
- `cd_reset` and `rage_boost` are written to the durable run combat state by the
  trader endpoint. `/run/start` applies the pending effect once, after the battle
  session is created, and the client cannot claim it for free by sending empty
  cooldowns. The next score/finish writes the resulting state back.

## Lease generation and stale workers

Case and Daily Shop purchases use `purchase_id`, `lease_token` and
`lease_generation`. Every effect statement (debit, slot/free-case claim, pity
CAS, card grants, counters and completion) checks the active lease. A stale
worker that lost its lease affects zero rows and cannot complete a newer
purchase. Case reclaim increments the generation after the 30-second grace
period; Daily Shop uses the existing five-minute reclaim window.

## Test-harness limit

The repository tests run against `node:sqlite` (`tests/helpers/d1.ts`). Its
`batch()` now wraps statements in `BEGIN/COMMIT` and rolls back on error to
match D1's atomic batch contract. This is still a local shim: it does not prove
Cloudflare D1 concurrency, network retries or staging behavior. Those remain a
staging gate.

## Known partial areas

- Raid damage and ranking stay `ranked:false` /
  `ranking_status:provisional_client_damage`; active provisional rows cannot
  mint new crowns. A provisional solo finish does not consume the daily reward
  day. No raid replay exists, so the leaderboard and world HP progress remain
  provisional and must not be described as competitive.
- Real Cloudflare D1 concurrency is not tested; see `docs/D1_STAGING_PLAN.md`.
- No production deploy or remote migration was performed for PHASE 7.4.
- Physical Telegram WebView remains untested; see
  `docs/TELEGRAM_WEBVIEW_QA.md`.
