# Таня vs Бывшие — игра

Отдельный Cloudflare Worker для игры: статика `/game/` и API `/api/game/*`.
Бот живёт в отдельном репозитории и отдельном Worker:

- бот: https://github.com/Ga4iGnida/telegram-poop-game
- игра: https://telegram-poop-game.klaksivex.workers.dev/game/

Оба Worker'а используют одну D1-базу `telegram-poop-bot`. Схема — в `migrations/`.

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
