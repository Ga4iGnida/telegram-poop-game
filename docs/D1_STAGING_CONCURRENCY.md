# D1 staging concurrency runbook (PHASE 4)

Local `node:sqlite` tests are only a fast contract check. They are **not**
evidence of remote D1 transaction or concurrency behavior.

## Preconditions

- A dedicated staging D1 database (never production).
- Migrations `0001`–`0017` applied from this repository, the canonical source.
- Two independent clients/sessions for the same test user, plus a second user.
- `PAYMENTS_ENABLED=false`; no live Stars transactions.

## Apply

```bash
npx wrangler d1 migrations apply DB --local   # local schema repeatability
# staging only, after explicit owner approval:
# npx wrangler d1 migrations apply DB --remote --env staging
```

## Cases

1. Two `POST /api/game/battle/action` requests with the same
   `expected_state_version`: exactly one state version advances; the other gets
   `409 stale_state`; only one row exists for that version.
2. Same `action_id` + same action twice: both return the same `state_version`
   and `rolls`; `idempotent=true` on the retry.
3. Same `action_id` + different action: `409 action_conflict`; no RNG advance.
4. Two windows for one user: older window retries after the newer window moved
   the version; it must not overwrite the newer snapshot.
5. Two users start different battles: RNG vectors and action rows are isolated.
6. Two score/reward submits for one run: one reward claim; no duplicate
   currency/XP.
7. Two shop buys or case pulls with the same balance: no negative balance and
   at most one grant per idempotency key.
8. Refund delivered twice: one order transition; no second currency debit.
9. Kill the game Worker after Telegram refund but before entitlement revoke:
   the bot’s `revocation_pending` state must complete via cron.
10. Inject a failure between debit and grant: recovery must leave no free item
    and no double debit.

Record query evidence (`state_version`, row counts, balances, order status) and
exact HTTP statuses. Do not switch the staging run to production D1.
