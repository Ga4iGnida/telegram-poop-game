# PHASE 7 — Combat Parity & Replay Certification

Цель: сервер обязан воспроизводить любое боевое поведение, которое влияет на
победу, урон, счёт, прогрессию или награды. Пока таблица содержит значимую
механику со статусом «Нет», полная replay certification не пройдена.

Статусы:

- **Да** — поведение совпадает и покрыто тестом/replay-проверкой.
- **Частично** — основная ветка совпадает, но есть известные расхождения.
- **Нет** — сервер не воспроизводит механику или она не проверена.

## Таблица совместимости

| Механика | Client | Server | Проверено | Комментарий |
|---|---|---|---|---|
| Секретный RNG seed | не получает | D1 + HMAC-SHA256 | Да | seed не входит в ticket/API; API и protocol tests |
| Server action log / idempotency | отправляет `run_id`, `action_id`, version | CAS + replay | Да | battle-api tests, browser smoke |
| Trusted resume | применяет snapshot | `GET /battle/active` | Да | reload/resume в browser smoke; API tests |
| Критические удары | Да | Да | Частично | `crit_next` королевы исправлен; нужен полный набор карт/талантов |
| Категорийные синергии (3 карты) | Да | Частично | Да | attack/toxic/guard/combo добавлены; покрыт attack-тест, нужен полный matrix |
| Таланты (`atk_pct`, combo, low-HP, armor pen, stun) | Да | Частично | Частично | сервер получает D1 snapshot; покрыты atk/cost/crit/armor/DoT, нужен полный matrix |
| DoT-порядок и тики | герой раньше босса | герой раньше босса | Частично | порядок исправлен; нужен тест смертельного тика |
| Boss scripts | Да | Частично | Нет | Vova/Nikita/phase2 есть; часть механик и порядок фаз не покрыты |
| Cost modifiers / `u_ruslan_exam` | Да | Нет | Нет | скидка не входит в setup/reducer |
| Уровневый cooldown карт | Да | Да | Частично | исправлено; нужен полный matrix карт |
| Карты и их уровни | Да | Частично | Нет | не все поля уровней входят в simulator |
| Способности напарниц | Да | Да | Частично | CD/uses/ult charge добавлены; нет полного matrix всех 24 навыков |
| Предметы | Да | Частично | Нет | поддержка проверяется, но не все эффекты воспроизведены |
| Вражеские summons | Да | Частично | Нет | лимит 2 и tags есть; deathrattle/ауры не полностью |
| Hardmode modifiers | Да | Частично | Нет | hooks есть; таланты/синергии/скрипты всё ещё расходятся |
| Endless encounter | Да | Частично | Нет | только bounds, нет полной генерации/replay |
| Raid | Да | Нет | Нет | `run_damage` и лидерборд остаются client-derived/unverified |
| Story stages 1–12 | Да | Частично | Нет | нет полного E2E-прогона всех этапов |
| Hardmode tiers 1–10 | Да | Частично | Нет | сессии открываются; полный replay matrix отсутствует |
| Score ledger / повторная выдача | — | Да | Да | `game_battle_results`, API tests, browser `/score` verified |
| Legacy `/score` fallback | старый клиент | audit-only | Да | тело `combat` больше не пишет ledger/score; тест score-integrity |
| Покупки/кейсы | Да | Частично | Нет | атомарность debit/claim/grant не сертифицирована |

## Release gates

1. Закрыть каждую строку «Нет» или явно исключить механику из scoring/rewards.
2. Прогнать Normal 1–12, Hardmode 1–10, Endless и Raid на одном fixture-наборе.
3. Запретить legacy `/score` как обходной путь для verified-прогресса.
4. Проверить все покупки при сбое между debit/claim/grant.
5. Только после этого — staging D1 concurrency (PHASE 8), Telegram WebView E2E
   (PHASE 9), финальный security audit и release (PHASE 10).
