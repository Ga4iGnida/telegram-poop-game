# Endless progression — PHASE 7.3

## Source of truth

A verified Run is stored in `game_endless_runs`; each generated node is stored
in `game_endless_nodes`. The client sends only a choice from the offers the
server already returned. The route owns:

- `cycle`, `node_index`, `node_status` (`offers` / `active` / `failed`);
- `current_kind` and `current_node_json` (the generated boss/setup);
- `offers_json`, `mutator_id`, `state_version`;
- `tokens`, `hero_hp`, `hero_max_hp`, `buffs_json`, `combat_state_json`;
- `deck_json`, `deck_levels_json`, `items_json` and `last_event_json`;
- `best_node`, `completed_nodes`, `battle_wins`, `total_damage`;
- `active_battle_id` / `active_battle_claimed_at` (one canonical combat session);
- the secret `rng_seed` and `rng_counter`.

The public response never contains `rng_seed`.

## API

- `POST /api/game/endless/start` — creates the run (or returns the existing one).
- `GET /api/game/endless/state?run_id=...` — returns the canonical route.
- `POST /api/game/endless/choose` — validates that the choice is one of the
  stored offers; for node 4 the server generates the boss without an offer.
- `POST /api/game/endless/complete` — camp/event/leave transition; idempotent
  by `transition_id` and guarded by `expected_version`. Camp `remove` chooses and
  commits the card removal server-side.
- `POST /api/game/endless/trader` — purchase; the server owns the relic roll,
  token debit and item snapshot. Idempotent by item in the node. `cd_reset` and
  `rage_boost` write pending values to `combat_state_json`; `/run/start` applies
  them to the next battle and then clears them.
- `POST /api/game/run/start` — for an active route node, overwrites the submitted
  boss/start-summons, deck, card levels, items, card/ally cooldowns and hero rage
  with the stored server run snapshot before creating `game_battles`. A
  DB-level claim (`claimEndlessBattle`) allows only one battle id per node;
  a different id gets `409 endless_battle_already_started`.

## RNG

Each run gets 32 random bytes via `crypto.getRandomValues`; only the hash of the
public route is exposed. Node content is derived with HMAC-SHA256 from
`seed + run_id + rng_counter` (the same primitive as battle action vectors).
The counter advances when a node is chosen and when a node is completed. A
retry reads the stored `current_node_json` instead of regenerating.

## Progression

- A combat node completes only after a finished server battle is accepted by
  the score ledger; `score` then calls `completeEndlessBattle`.
- A loss marks the route `failed`; it does not advance.
- Camp completes on a validated `heal` / `remove` / `summon` choice.
- Trader purchases do not advance the node; `leave` does.
- After node 4 the server increments `cycle`, resets `node_index` to 0 and
  rotates `mutator_id`; `best_node` is the canonical `(cycle-1)*5 + node + 1`.
- `battle_wins` counts only verified won battles. `completed_nodes` counts all
  completed nodes, including camp/trader/event. `endless_best_wave` for new
  verified rows is the canonical `best_node`; old rows remain legacy.

## Score

`scoreVerifiedBattle` uses the per-battle formula (config reward + speed + HP,
scaled by the server-owned cycle). The submitted `score`/`damage`/`wave` are
ignored. The ledger is unique on `(user_id, run_id, battle_id)`, so duplicate
score submissions do not advance the route or pay twice.

## Evidence

Local clean run `1796488369151` (Tanya, client build `vca2c04a41f`):

| Node | Type | Encounter | Client state | Server state | Verified |
|---:|---|---|---|---|---|
| 0 | wave | `creep_vanya_1` | wave | completed, battle `e1-…` | yes |
| 1 | wave | `creep_vanya_2` | wave | completed, battle `e2-…` | yes |
| 2 | elite | `vanya` | elite | completed, battle `e3-…` | yes |
| 3 | wave | `creep_vova_1` | wave | completed, battle `e4-…` | yes |
| 4 | boss | `vanya` | boss (auto-generated) | completed, battle `e5-…` | yes |

`game_battles`: 5 finished, **0 abandoned**. Route after the run:
`cycle=2`, `node_index=0`, `best_node=5`, `completed_nodes=5`,
`battle_wins=5`, `verified_endless_wave=5`, `verified_endless_score=1641`.

The browser automation used real clicks/actions and reloaded the same route
between nodes. Camp was separately exercised through the server and advanced a
route from node 0 to node 1. This proves the server-owned path for one hero; it
does not certify Jenya, Ruslan, all six heroes, or physical Telegram WebView.
