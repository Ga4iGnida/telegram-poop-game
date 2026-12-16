<p align="center"><img src="README-banner.svg" alt="Таня vs Бывшие — Telegram Mini App" width="100%"></p>

<p align="center">
  <a href="https://telegram-poop-game.klaksivex.workers.dev/game/"><img src="https://img.shields.io/badge/PLAY-Open_the_game-c6a56b?style=for-the-badge&logo=html5&logoColor=181916" alt="Play the game"></a>
  <a href="https://github.com/Ga4iGnida/telegram-poop-bot"><img src="https://img.shields.io/badge/TELEGRAM-Bot-229ED9?style=for-the-badge&logo=telegram&logoColor=white" alt="Telegram bot"></a>
  <a href="https://github.com/Ga4iGnida/telegram-poop-game"><img src="https://img.shields.io/badge/SOURCE-GitHub-24292f?style=for-the-badge&logo=github&logoColor=white" alt="Source code"></a>
</p>

# Таня vs Бывшие — HTML5 Roguelite

**A turn-based card roguelite built as a Telegram Mini App.** The game runs in a browser, while battle outcomes and progression are validated by the server.

| | |
|---|---|
| **Game** | [Open the live game](https://telegram-poop-game.klaksivex.workers.dev/game/) |
| **Telegram bot** | [Open bot repository](https://github.com/Ga4iGnida/telegram-poop-bot) |
| **Architecture** | Separate Cloudflare Worker for the game client and API |
| **Persistence** | Cloudflare D1 |
| **Related design doc** | [GDD.md](GDD.md) |

## What makes it tick

- **Turn-based card combat** with a browser-based game client.
- **Server-authoritative battles:** actions are validated and canonical battle state is stored server-side.
- **Persistent progression:** game data and battle records are backed by D1.
- **Separate services:** the bot and game deploy independently, while sharing the canonical D1 database.
- **Idempotent actions:** retries do not silently reroll or duplicate accepted game actions.

## Local development

```powershell
npm install
copy .dev.vars.example .dev.vars
# Fill in BOT_TOKEN, ADMIN_ID and ADMIN_USERNAME
npm run db:migrate:local
npm run dev
```

Open the game at `http://127.0.0.1:8788/game/`.

Run checks:

```powershell
npm test
npm run typecheck
```

## Repository map

| Path | Purpose |
|---|---|
| `src/` | Worker and game API |
| `static/game/` | HTML5 game client and static assets |
| `migrations/` | Canonical game database schema |
| `tests/` | Automated tests |
| `GDD.md` | Game design document |

<details>
<summary><strong>Developer documentation — deployment, payments, protocol and staging</strong></summary>

# Таня vs Бывшие — игра

Отдельный Cloudflare Worker для игры: статика `/game/` и API `/api/game/*`.
Бот живёт в отдельном репозитории и отдельном Worker:

- бот: https://github.com/Ga4iGnida/telegram-poop-bot
- игра: https://telegram-poop-game.klaksivex.workers.dev/game/

Оба Worker'а используют одну D1-базу `telegram-poop-bot`. Канонический
источник схемы — `telegram-poop-game/migrations/`. Бот не должен добавлять
новые игровые таблицы в свой `migrations/`; его `0008_payment_events.sql`
содержит только служебный inbox платежных событий.

## Локально

```powershell
npm install
copy .dev.vars.example .dev.vars
# BOT_TOKEN, ADMIN_ID, ADMIN_USERNAME
npm run db:migrate:local
npm run dev
```

Игра: `http://127.0.0.1:8788/game/`.

## Проверки

```powershell
npm test
npm run typecheck
```

## Деплой

```powershell
.\node_modules\.bin\wrangler secret put BOT_TOKEN
.\node_modules\.bin\wrangler secret put ADMIN_ID
.\node_modules\.bin\wrangler secret put ADMIN_USERNAME
npm run deploy
```

`PUBLIC_URL` в `wrangler.jsonc` должен совпадать с адресом этого Worker'а.

## Telegram Stars

Платежи выключены по умолчанию. Чтобы включить:

```powershell
.\node_modules\.bin\wrangler secret put PAYMENTS_WEBHOOK_SECRET
# затем задать PAYMENTS_ENABLED=true в wrangler.jsonc (vars) и задеплоить
```

`POST /api/game/payments/invoice` создаёт счёт в XTR. Бот остаётся
единственным владельцем Telegram webhook; после `successful_payment` он
вызывает `POST /api/game/payments/confirm` с заголовком
`X-Payments-Secret` и телом:

```json
{"order_id":"...","telegram_payment_charge_id":"...","total_amount":30,"currency":"XTR"}
```

Повторный confirm идемпотентен. Возвраты выполняются в боте через
`refundStarPayment`; игровой Worker только фиксирует заказ.

## Платежный мост с ботом

Бот вызывает внутренние endpoints игры только с HMAC-SHA256 подписью:

```text
X-Payments-Timestamp: <unix seconds>
X-Payments-Signature: HMAC_SHA256(secret, "<timestamp>.<raw json>")
```

Подпись проверяется на стороне игры; `X-Payments-Secret` оставлен только
для обратной совместимости локальных тестов. События `successful_payment`
сохраняются в `bot_payment_events` до вызова игры, поэтому падение Game
Worker не теряет оплату; cron бота повторяет обработку.

## Приватность

Политика: `/game/privacy.html`, условия: `/game/terms.html`.
Экспорт — `GET /api/game/privacy/export`, удаление —
`POST /api/game/privacy/delete` с `{"confirm":"DELETE"}` и игровым токеном.

## PHASE 6: trusted battle state and resume

- Combat protocol is **v3 / sim 21**. The RNG seed is generated with Web Crypto,
  stored only in D1 (`game_battles.rng_seed`), and is never placed in the signed
  ticket, an HTTP response, a snapshot or `localStorage`. Legacy v2 tickets are
  rejected; old runs remain playable as unverified legacy.
- `POST /api/game/run/start` with `setup` creates a D1-backed battle session.
  The response contains only `battle_id`, `state_version`, status and the public
  snapshot. The battle row also stores protocol/sim/config versions, wave,
  Endless wave, encounter identity and an RNG counter.
- `POST /api/game/battle/action` requires `run_id`, `battle_id`, `action_id`,
  `expected_state_version` and the action. The server validates ownership, run
  binding, version and the reducer result, derives a committed 256-value
  HMAC-SHA256 vector from the secret seed, replays the existing simulator, and
  stores the action + canonical snapshot atomically.
- Repeated `action_id` with the same payload returns the stored snapshot and
  rolls. A different payload is `action_conflict`; a stale version is
  `stale_state`; a foreign run is `run_mismatch`; a retired battle is
  `battle_finished`; an old protocol is `battle_version_mismatch`.
- `GET /api/game/battle/active` and `GET /api/game/battle/:id` return the
  confirmed snapshot. The active endpoint is the resume source of truth; the
  client applies that snapshot after reload and before the next action.
- `POST /api/game/score` uses only a **finished server battle** row. It ignores
  client `won`, stage, difficulty, damage, score and `combat` payload, then
  writes the existing `game_battle_results` ledger. Score and reward retries are
  idempotent. If the action API has no finished battle, no verified score is
  granted.
- The legacy transcript shadow remains available only as a compatibility path
  for tickets whose action session was never created; it uses server-only HMAC
  vectors, ignores client rolls, and is not a trusted-resume substitute.
- Paid Stars currency is earned/purchased separated. Purchased currency is
  blocked from random cases, daily shop, rerolls, heroes, cosmetics and talent
  resets, so a refund cannot leave a free irrevocable entitlement. Payment
  ledger rows are retained for accounting.
- `PAYMENTS_ENABLED` remains false by default. No deploy or remote migration is
  part of PHASE 6.

## PHASE 7.1: server-owned Endless route

- Migration `0022_endless_economy.sql` adds the canonical Endless deck/items
  snapshot and case-purchase lease generations.
- Migration `0021_endless_routes.sql` adds `game_endless_runs`,
  `game_endless_nodes`, `game_endless_events`, and binds `game_battles` to
  `endless_node`/`endless_cycle`.
- `POST /api/game/endless/start`, `GET /api/game/endless/state`,
  `POST /api/game/endless/choose`, `POST /api/game/endless/complete` and
  `POST /api/game/endless/trader` own offers, node content, camp/trader effects,
  progression and cycle rotation.
- The secret RNG seed is D1-only; `rng_counter` derives offers and combat
  templates with HMAC-SHA256. A repeated choice/state request returns stored
  data, never a reroll.
- `/api/game/run/start` replaces a client-submitted Endless boss/start-summons
  with the stored node before battle creation.
- A combat node advances only after `/api/game/score` accepts a finished server
  battle. Camp/trader/event complete through idempotent transition IDs.
- Legacy clients without a v2 route still fall back to the old local path; this
  compatibility path is documented as partial and is not the certification path.

## PHASE 7.4: Endless trader combat authority

- Migration `0024_endless_battle_claim.sql` adds the DB-level claim timestamp
  and requires one canonical active battle id per Endless node.
- Migration `0023_endless_combat_state.sql` adds `combat_state_json` to
  `game_endless_runs`.
- The route now owns card/ally cooldowns and hero rage. `/run/start` overrides
  the submitted setup from that snapshot, or from the last active battle
  snapshot when the previous session was abandoned; a client cannot preload zero
  cooldowns or 100 rage.
- `cd_reset` and `rage_boost` are stored as pending effects by the trader
  endpoint and applied once at the next battle start; the purchase remains
  idempotent per node.
- Raid solo finishes marked provisional do not consume the daily reward day.
  Raid damage, world HP and ranking remain provisional and are not competitive.

### Staging D1 concurrency runbook

Local `node:sqlite` tests do not prove remote D1 concurrency. On a staging-only
D1 copy, apply migrations 0001-0023, then run two parallel clients with the same
user and verify: one action wins, the other gets `stale_state`, only one
`game_battle_actions` row per version exists, and a repeated action returns the
same `rolls`. Repeat for score/reward claims, shop buys, case pulls and refunds.
Never point this run at production D1.


</details>

<p align="center"><sub>Built with curiosity, Cloudflare Workers and a slightly unreasonable amount of game logic.</sub></p>
