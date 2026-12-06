# PHASE 6 — server battle state и resume

## Источник истины

Активный бой живёт в `game_battles`:

- `setup_json` — trusted setup с `seed: 0`;
- `snapshot_json` — последний canonical `CombatSnapshot`;
- `rng_seed` — 32-байтовый секрет, только D1;
- `rng_counter` / `state_version` — номер следующего действия;
- `protocol_version`, `simulator_version`, `config_tag`;
- `wave`, `endless_wave`, `enemy_kind`, `encounter_id`, `status`, `finished_at`.

`game_battle_actions` хранит `action_id`, `state_version`, `expected_version`,
canonical action, payload hash, committed rolls, result, snapshot, status,
winner, damage и turns. Уникальны `(user_id, battle_id, action_id)` и
`(user_id, battle_id, state_version)`.

## Поток

1. `POST /api/game/run/start` с `setup` создаёт battle row; seed не возвращается.
2. Клиент отправляет `POST /api/game/battle/action` с `run_id`, `battle_id`,
   `action_id`, `expected_state_version`, `action`.
3. Сервер проверяет владельца/run/версию, выводит HMAC-вектор для
   `state_version + 1`, пересчитывает бой текущим `simulateBattle` и одним D1
   batch пишет action и новый snapshot.
4. Клиент применяет `snapshot`; при 409/потере ответа перечитывает
   `GET /api/game/battle/active`.
5. `GET /api/game/battle/active` — resume на другом устройстве; локальный
   `localStorage` не является источником истины.
6. `POST /api/game/score` для v3-сессии принимает только `status = finished`
   строку, пересчитывает action log и пишет `game_battle_results` идемпотентно.
   Legacy-transcript shadow остаётся compatibility-путём для тикетов без
   action-сессии; он не даёт trusted-resume и не заменяет new score path.

## Ошибки

- `stale_state` — версия уже ушла вперёд; клиент перечитывает active.
- `action_conflict` — тот же action_id с другим payload/version.
- `run_mismatch` — battle принадлежит другому run.
- `battle_finished` / `battle_version_mismatch` — новый бой или старый протокол.
- `rng_unavailable` — нет server seed/вектора; состояние не меняется.

## Legacy

Сейвы без `combatProtocol:3` играются как legacy, но не получают verified
score. Новый бой создаёт новую v3-сессию. Старые агрегаты, награды и достижения
не удаляются.

## Retention

Battle rows/action log не удаляются автоматически и попадают в privacy export.
Удаление аккаунта удаляет `game_battles`, `game_battle_actions` и
`game_battle_results`. TTL/retention staging остаётся отдельной задачей.
