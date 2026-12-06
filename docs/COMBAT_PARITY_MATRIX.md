# Combat and economy parity matrix — PHASE 7.2

Last updated: 2026-12-04. This is a certification ledger, not a marketing claim.
`PARITY` means the server reproduces the client result for the covered scenario
and has a regression test. `PARTIAL` means the covered path is tested but a
known gap remains. `NOT_SUPPORTED` means the client behavior is absent on the
server. `NOT_TESTED` means no evidence yet.

| Механика | Client | Server | Test | Статус |
|---|---|---|---|---|
| Secret RNG seed | ticket/session, seed never exposed | D1 seed + HMAC action vectors | `battle-rng`, `combat-protocol` | PARITY |
| Action idempotency / version CAS | action id + expected version | atomic action row + CAS | `battle-api` | PARITY |
| Reload / active battle resume | snapshot + `run_id` | `game_battles` snapshot, stale-session retirement | `battle-api` | PARITY |
| Score ledger / duplicate battle | one result per battle | unique `(user_id, run_id, battle_id)`, applied slot | `score-integrity` | PARITY |
| Story score formula | score_reward + speed + HP | same server formula | `battle-api`, `score-integrity` | PARITY |
| Endless route generation | (v2) renders server node; legacy still local | `game_endless_runs` + secret HMAC RNG, offers and boss generated server-side | `endless-api` | PARITY (v2) |
| Endless node idempotency | repeated request + reload | `state_version` CAS, stored `current_node_json`, repeated start/state | `endless-api` | PARITY |
| Endless wave / node progression | displays server `cycle`/`node_index` | `best_node`, `completed_nodes`, `battle_wins`, `cycle` are separate server columns | `endless-api`, `score-integrity` | PARTIAL: legacy fallback still exists |
| Endless per-battle score | score_reward (scaled by cycle) + speed + HP | config reward + cycle + speed + HP from server wave | `endless-api`, `score-integrity` | PARITY (v2) |
| Endless Camp | heal / remove card / summon buff | server owns deck snapshot; remove/heal/summon commit with route CAS and replay | `endless-api` | PARITY (SQLite shim; D1 staging blocked) |
| Endless Trader | shop UI | server owns price/tokens and hidden relic roll; item list is part of the run snapshot; `cd_reset`/`rage_boost` are stored in run combat state and applied at `/run/start` | `endless-api`, `combat-sim` | PARITY (SQLite shim; real D1 staging blocked) |
| Endless cycle 2 / mutator | cycle display + mutator | server rotates `cycle`, `node_index` and `mutator_id` | `endless-api` | PARITY |
| Story stage 1–12 / Hardmode 1–10 | full client matrix | replay + score | existing tests | PARTIAL: full matrix not run in one scenario |
| Basic attack / damage / crit | client formulas | simulator mirrors covered paths | `combat-sim` | PARTIAL |
| Block / shields | client | server sanitizes start; replay | `combat-sim`, `battle-api` | PARTIAL |
| Energy / rage / combo | client | server snapshot + replay | `combat-sim` | PARTIAL |
| Category synergies (toxic/attack/guard/combo) | 3-card counters | attack covered; other categories partial | `combat-sim` | PARTIAL |
| Talents (`atk_pct`, combo, low-HP, armor pen, stun) | full client tree | snapshot + selected support | `combat-sim`, `db-meta` | PARTIAL |
| Cost modifiers / `u_ruslan_exam` | client `costMods` | partial / not certified | — | NOT_TESTED |
| DoT order / shield absorption / death | hero-first canon | hero-first, shield first | `combat-sim` | PARTIAL: lethal-tick matrix not exhaustive |
| Boss phases / enrage / summons / thorns | full scripts | many hooks mirrored | `combat-sim` | PARTIAL |
| Ally cooldowns / uses / ult charge | client state | server ally state + replay | `combat-sim` | PARTIAL |
| All 68 cards | full data | data fields locked by `card-data`; effects not all replayed | `card-data` | PARTIAL |
| Legacy `/score` body.combat | old clients | audit only, never writes ledger | `score-integrity` | PARITY (closed) |
| Raid damage/rewards/leaderboard | client `run_damage` | rewards blocked; rows are provisional/unranked; active provisional rows cannot mint crowns | `db-raid` | PARTIAL: honest display, no replay |
| Daily shop purchase | debit/claim/grant | durable `game_shop_purchases`; crash recovery covered | `db-shop` | PARITY |
| Case purchase | debit + random grant | `game_shop_purchases` replay, lease generation, 30s stale claim, immutable `result_json`; batch rollback | `db-shop`, `api` HTTP | PARTIAL (SQLite shim; real D1 staging blocked) |
| New creeps: summon / adaptive / cleanse / tax / enrage | moves + telegraph | `sim.ts`, `trust.ts`, capture, coverage | `combat-sim`, `combat-coverage`, `config-integrity` | PARITY (HP-only adaptive; balance not playtested) |
| Extra bosses (Ревизор, Свекровь) | Endless portrait + phases | server Endless boss rotation + replay | `endless-api`, `combat-sim` | PARTIAL: Endless only, not Story/Hardmode |
| «Второе дыхание» | risk button, 10 HP | `POST /api/game/run/risk`, ledger, one-shot token, `/run/start` enforcement | `api`, `battle-api`, `endless-api` | PARITY (SQLite shim; real D1 staging blocked) |
| Physical Telegram WebView | real device | — | — | NOT_TESTED |

## Known release gates

- Full Normal 1–12 and Hardmode 1–10 replay matrix in one automated scenario.
- Clean browser run on Tanya, Jenya and Ruslan (the 2026-12-05 clean run covers Tanya).
- Legacy Endless routes must be retired or explicitly rejected before claiming all runs are server-authoritative.
- Raid replay or final removal of the provisional competitive ranking.
- Real D1 concurrency (staging, see `docs/D1_STAGING_PLAN.md`) and physical Telegram WebView.
