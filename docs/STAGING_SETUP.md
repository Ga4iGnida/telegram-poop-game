# Isolated staging setup

Status: **BLOCKED**. No staging D1 database or credentials are configured in this
workspace. This document is a runbook, not evidence of a staging run.

## Requirements

- A dedicated Cloudflare account/project for staging (or a dedicated D1 name).
- A separate Worker named e.g. `telegram-poop-game-staging`.
- A separate D1 database bound as `DB`; **never** point staging at the production
  database id.
- Separate `BOT_TOKEN`, `GAME_TOKEN_SECRET` and other secrets; never copy
  production secret values into the repository.
- `PAYMENTS_ENABLED=false` unless a separate payments sandbox is explicitly
  approved.

## Configuration

Create a staging Wrangler config (or an `env.staging` block) with its own
`name`, `d1_databases[].database_id` and `vars.PUBLIC_URL`. Do not reuse the
production `DB` binding. Keep the file out of production deployment scripts
until it has been reviewed.

Names only (values must be provided by the operator):

- `DB`
- `BOT_TOKEN`
- `GAME_TOKEN_SECRET`
- `PUBLIC_URL`
- `BOT_USERNAME`
- `GAME_SHORT_NAME`

## Migration order

Apply the game repo migrations in order as the canonical shared schema:

`0001` … `0024_endless_battle_claim.sql`.

Do not apply bot `0008` again if the shared game migration already created the
same inbox table; verify with a schema diff first.

## Isolation checks

1. Run `wrangler d1 list` and confirm staging and production ids differ.
2. Inspect the deployed Worker bindings; confirm `DB.database_id` is staging.
3. Confirm staging `PUBLIC_URL` is not the production hostname.
4. Make one harmless read/write, then verify it is absent from production.
5. Keep staging secrets in the platform secret store, not in Git.

## Required scenarios

Follow `docs/D1_STAGING_PLAN.md`: case same/different ids, lease takeover,
trader/camp parallel transitions, Endless battle claim race, claim crash
recovery, reload snapshot, Raid provisional crowns. Record exact HTTP statuses,
D1 rows and Worker versions.

## WebView

Use `docs/TELEGRAM_WEBVIEW_QA.md` on physical iOS and Android Telegram builds
after staging is reachable. A local Playwright run does not satisfy this gate.
