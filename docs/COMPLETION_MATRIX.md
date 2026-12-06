# Completion matrix — local RC

Legend: **PASS** = executed locally and asserted; **PARTIAL** = executed but a
known path is not covered; **BLOCKED** = cannot be executed in this
environment; **NOT DONE** = no evidence.

| System | Feature | Unit | API | Integration | Client | Status | Evidence |
|---|---|---|---|---|---|---|---|
| Combat | Secret RNG / no seed leak | yes | yes | yes | yes | PASS | `battle-rng`, `battle-api`, `combat-protocol` |
| Combat | Action idempotency/CAS | yes | yes | yes | yes | PASS | `battle-api` |
| Combat | Reload/resume | yes | yes | yes | yes | PASS | `battle-api`, `endless-api` |
| Combat | Server score ledger | yes | yes | yes | yes | PASS | `score-integrity` |
| Heroes | 6 hero configs + ults | yes | partial | partial | yes | PARTIAL: all 6 ultimates start; full kit matrix not exhaustive | `combat-heroes`, `hero-selection` |
| Cards | 80 configured cards (68 base + 12 unique) | yes | partial | partial | yes | PARTIAL: every card is support-checked and playable; not every unique effect is asserted independently | `combat-all-cards`, `card-data`, `combat-coverage` |
| Items | 26 items | yes | partial | partial | yes | PARTIAL: support/data contract, not every item in a full battle | `combat-coverage`, `combat-sim` |
| Talents | AP/tree/multi-parent | yes | yes | partial | yes | PARTIAL: server-side trust and multi-parent tests; full tree matrix not replayed | `db-meta`, `combat-protocol` |
| Synergies | Category/pair synergies | yes | partial | partial | yes | PARTIAL | `combat-sim` |
| Allies | Skills/ults/cooldowns | yes | partial | partial | yes | PARTIAL: six ally kits start; full cooldown/use matrix not exhaustive | `combat-sim`, `combat-heroes` |
| DoT | Poison/burn/order/shield | yes | partial | partial | yes | PARTIAL: key order and shield tests, not every source | `combat-sim` |
| Summons | Lifecycle/targeting/deathrattle | yes | partial | partial | yes | PARTIAL | `combat-sim` |
| Controls | Stun/freeze/weak/vuln/resist | yes | partial | partial | yes | PARTIAL | `combat-sim` |
| Bosses | 48 configured encounters/phases | yes | partial | partial | yes | PARTIAL: coverage manifest + phase hooks, not every script in one replay | `combat-coverage`, `combat-sim` |
| Story | Normal stages 1–12 | no | partial | partial | yes | PARTIAL: stage gates/score tested; full 12-stage replay in one scenario not certified | `api`, `score-regression` |
| Hardmode | Tiers 0–10 | yes | partial | partial | yes | PARTIAL: AP, gates and selected tiers tested; full 1–10 matrix not run | `db-meta`, `battle-api` |
| Endless | Start/offers/camp/trader/score/cycle | yes | yes | yes | yes | PASS locally: full 5-node cycle + claim races | `endless-api` |
| Endless | One battle id per node | yes | yes | yes | yes | PASS locally: DB claim, concurrent races, stale takeover | `endless-api` P0 tests |
| Endless | Pending rage/cd effects | yes | yes | yes | yes | PASS locally: exactly-once apply/consume | `endless-api` |
| Endless | Abandon/resume rage | partial | yes | yes | no | PARTIAL: server resume tested; browser abandon E2E not run | `endless-api`, `battle-api` |
| Raid | Provisional safety | yes | yes | partial | yes | PARTIAL: no crowns/rewards/daily consumption; damage/world HP still client-based | `db-raid`, `api` |
| Cases | Durable purchase/rollback/replay | yes | yes | partial | yes | PASS locally; real D1 concurrency BLOCKED | `db-shop` |
| Daily Shop | Purchase/idempotency/recovery | yes | yes | partial | yes | PASS locally; real D1 concurrency BLOCKED | `db-shop` |
| Stars | Disabled groundwork/refund ledger | yes | yes | partial | n/a | PARTIAL: no real payments, disabled by default | `payments-api`, `db-shop` |
| Privacy | Export/delete | yes | yes | partial | yes | PASS locally | `privacy-api` |
| Security | Auth/ownership/score forgery | yes | yes | partial | n/a | PARTIAL: main paths tested; no external pentest | `api`, `score-integrity`, `combat-protocol` |
| Mini App | Responsive smoke | no | n/a | partial | yes | PARTIAL: local Playwright viewports; physical WebView NOT DONE | prior local smoke, `static-hotfix` |
| Mini App | Telegram lifecycle/theme/back | no | n/a | no | no | BLOCKED | needs physical Telegram |
| D1 | Real concurrency | no | no | no | no | BLOCKED | no staging config |

## Release gates

1. Full all-card, all-item and all-hero effect certification (not only support).
2. Full Normal 1–12 and Hardmode 1–10 replay matrix.
3. Physical Telegram iOS/Android WebView.
4. Isolated staging D1 concurrency and crash/lease takeover.
5. Raid replay or explicit permanent non-competitive product decision.
