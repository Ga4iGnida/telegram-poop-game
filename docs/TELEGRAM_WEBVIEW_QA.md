# Telegram WebView QA — PHASE 7.4

Status: **prepared, not executed on a physical device**. Local browser and API
tests are not a substitute for Telegram iOS/Android WebView.

## Test matrix

Run every row on at least one iOS Telegram build and one Android Telegram build.
Record Telegram version, OS version, device, screen size, account, build hash and
exact result.

| # | Scenario | Pass condition |
|---:|---|---|
| 1 | Open Mini App from the bot menu button | Auth completes; no "unauthorized"; menu renders |
| 2 | 320×568 viewport (iPhone SE class) | No horizontal scroll; hand cards and action buttons reachable |
| 3 | 360×640 / 390×700 / 390×844 | Battle header, boss, hero, hand and log do not clip |
| 4 | Start Story stage 1 and play two cards | Server accepts actions; no local-only fallback toast |
| 5 | Reload mid-battle | Same battle id/version resumes; HP, hand, boss and cooldowns match |
| 6 | Kill a creep and continue | Score is `accepted:true` / `verified`; next stage opens |
| 7 | Endless start → one combat node | Server route has a node and a finished verified battle |
| 8 | Endless camp heal / remove | Route version advances once; deck/HP match after reload |
| 9 | Endless trader `rage_boost` | Tokens debit once; next battle starts with the server rage value |
| 10 | Endless trader `cd_reset` | Next battle starts with no card/ally cooldowns; a forged setup cannot clear them |
| 11 | Two Telegram windows / same account | Second window gets a stale-state conflict, not divergent state |
| 12 | Disable animations in settings | No looping VFX; battle remains playable |
| 13 | Raid screen | Provisional warning visible; no reward toast; rank marked provisional |
| 14 | Deep link / reopen after backgrounding | No duplicate score or duplicate purchase |
| 15 | Network loss during action | Client reports rejection/retry; after reload no duplicate action or reward |

## Evidence to capture

- Screenshot or screen recording for clipping scenarios.
- `battle_id`, `state_version`, action statuses and `/api/game/score` response.
- `game_endless_runs.combat_state_json` before/after trader purchase.
- Console/network log with no uncaught errors.
- Build hash from the asset query string (`?v=...`).

## Known blockers before release

- No physical Telegram WebView run in this repository.
- Real D1 concurrency is still blocked; see `docs/D1_STAGING_PLAN.md`.
- Raid has no server replay; only its reward/crown paths are blocked.
