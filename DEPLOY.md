# Деплой игры

Игра — отдельный Cloudflare Worker со статикой из `static/`. Бот деплоится
из репозитория `telegram-poop-bot` и здесь не обновляется.

## Один раз подключить Git

В Cloudflare Dashboard:

1. **Workers & Pages** → `telegram-poop-game`.
2. **Settings** → **Builds** → **Connect**.
3. Выбрать GitHub-репозиторий `Ga4iGnida/telegram-poop-game`.
4. Production branch: `master`.
5. Build command: `npm run check`.
6. Deploy command: `npm run deploy`.
7. Preview builds: **выключить**.
8. Сохранить и выполнить первый build.

После этого каждый push в `master` запускает:

```text
npm run check   # тесты + typecheck
npm run deploy  # wrangler deploy + загрузка static/
```

Если `npm run check` упал, деплой не выполняется. Секреты Worker при
деплое не меняются.

## Миграции D1

В этой итерации добавлены `0012_security_hardening.sql`,
`0013_payments.sql`, `0014_content_safety.sql`,
`0015_bot_payment_inbox.sql`, `0016_paid_tugriki.sql`,
`0017_trusted_battles.sql`, `0018_score_integrity.sql`,
`0019_battle_resume.sql`, `0020_content_safety.sql`, `0021_endless_routes.sql`, `0022_endless_economy.sql`, `0023_endless_combat_state.sql` и `0024_endless_battle_claim.sql`. Они автоматически **не применяются**. Перед
деплоем кода, которому нужна новая схема, выполнить вручную:

```bash
npm run db:migrate:remote
```

Автодеплой не должен менять схему без контроля: откат кода не откатывает
миграцию. База `telegram-poop-bot` общая с ботом.

## Откат

- Код: `git revert <commit>` и push — Cloudflare соберёт и задеплоит
  предыдущую версию.
- Быстро: Worker → **Deployments** → **Version History** → выбрать
  предыдущую версию → rollback.
- Миграции D1 откатываются отдельно, вручную.

## Если автодеплой не сработал

Проверить **Deployments** → **View build history**. Частые причины:
упали тесты, изменился `wrangler.jsonc`, нет доступа к GitHub-репозиторию.
Локальный аварийный деплой всё ещё работает: `npm run deploy`.
