# PHASE 5 — целостность score и damage

## Источник истины

| Показатель | До PHASE 5 | После PHASE 5 |
|---|---|---|
| `damage` / `total_damage` | тело `/score` | сумма уникальных `game_battle_results.damage` |
| `battle_damage` | тело `/score` | серверный replay (`CombatResult.damage`) |
| `score`, `act_score` | тело `/score` | серверная формула по `CombatResult` |
| `turns` / `battle_turns` | тело `/score` | `CombatResult.turns + 1` |
| `won` / `battle_won` | тело `/score` | `CombatResult.winner` |
| `max_stage` | stage из тела | только подтверждённый boss/final clear |
| `wins_count` | `won` из тела | только первый подтверждённый final win |
| `best_turns` | тело | сумма серверных боёв победного run |
| `endless_wave` | тело | `1 + floor(server_damage / 250)` |
| `hardmode` multiplier | тело difficulty | difficulty из тикета + серверный replay |
| XP / tugriki / case files | client damage / enemy_kind | только подтверждённый result |
| Raid contribution | `run_damage` из тела | **пока unverified**, помечается явно; награды заблокированы |

## Ledger

`migrations/0018_score_integrity.sql` добавляет:

- `game_battle_results` — уникальный `(user_id, run_id, battle_id)`;
- серверные поля `damage`, `turns`, `score`, `won`, `final_won`, `cleared_stage`;
- `applied` для восстановления после падения между записью result и агрегатом;
- `game_scores.verified_*` и `verification_status` (`legacy`/`mixed`/`verified`);
- `game_run_receipts.server_*` для дельт и идемпотентности;
- `raid_participants.verification_status` (новые raid-записи — `unverified`).

Старые агрегаты не перезаписываются. Они остаются в таблице и получают
`verification_status = 'legacy'`; при появлении первого verified result строка
становится `mixed`, а новые значения учитываются отдельно в `verified_*`.

## Score

Story score повторяет текущую клиентскую формулу, но считается на сервере:

```text
enemy.score_reward
+ max(15, 160 - battle_turns * 15)
+ (creep ? floor(hero_hp / 2) : hero_hp)
+ (stage 12 boss win ? 500 * config.multipliers.score : 0)
```

Hardmode multiplier применяется один раз к score боя. Endless пока использует
серверный damage как score и выводит wave из него; это ограничение отмечено в
отчёте.

## Ограничения

- **Trusted resume** закрыт для protocol v3: `/api/game/battle/active` отдаёт
  canonical snapshot, клиент применяет его после reload, а score принимает
  только finished server battle. Legacy-сейвы без `combatProtocol:3` остаются
  playable, но не получают verified score.
- **Endless** не имеет полной wave/reward replay-модели; конкурентный score
  защищён, но точная продуктовая формула Endless ещё требует отдельного этапа.
- **Raid** по-прежнему принимает клиентский `run_damage` с watermark/daily-cap,
  но маркируется `unverified`; это не verified-рейтинг. Пока нет серверного replay,
  raid sync, solo progress и solo finish не выдают XP/Tugriki/ally XP и возвращают
  `reward_blocked: "unverified"`.
- **Raid leaderboard** ранжируется по клиентскому `total_damage`; для
  соревновательного режима нужен отдельный verified replay и пересчёт.
- Тесты используют `node:sqlite` shim. Реальная D1 concurrency не проверялась.
