# Endless relic parity — PHASE 7.4

| Effect | Before | Server-owned behavior |
|---|---|---|
| `cd_reset` | Client cleared `cardCooldowns` and ally `cd`; server only debited 2 tokens. | Canonical cooldowns live in `game_endless_runs.combat_state_json`; `/run/start` clears them once from the purchased effect. |
| `rage_boost` | Client added +50 rage immediately; server did not know. | Server stores `pending_rage`, adds it to the next battle setup, and persists the resulting rage. |
| Repeat purchase | `node.bought` blocked the same node, but a reload could re-declare the effect client-side. | Purchase and effect are written to the durable run state; a retry returns the same result. |
| Battle start | Server started with no cooldowns, client kept leftovers. | Setup cooldowns/ally cooldowns are sanitized and initialized by the server simulator. |

`cd_reset` and `rage_boost` are intentionally non-refreshable on one trader node.
The effect applies at the next battle start, not while the trader screen is open.
