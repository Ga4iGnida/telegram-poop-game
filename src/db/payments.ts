import type { Env } from "../env";
import { paymentProduct } from "../payments/catalog";
import { all, batch, first, run, stmt } from "./client";
import { getOrCreateMetaProfile } from "./meta";
import { grantPurchaseEntitlements, revokePurchaseEntitlements } from "./monetization";

export interface PaymentOrder {
  id: string;
  user_id: number;
  sku: string;
  amount_xtr: number;
  currency: string;
  status: string;
  charge_id: string | null;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  delivered_at: string | null;
}

export type DeliveryResult =
  | { ok: true; order: PaymentOrder; already: boolean }
  | { ok: false; error: string };

export async function createPaymentOrder(
  env: Env,
  userId: number,
  sku: string,
  amountXtr: number,
): Promise<PaymentOrder> {
  const id = crypto.randomUUID();
  await run(
    env,
    "INSERT INTO game_payment_orders (id, user_id, sku, amount_xtr, currency) VALUES (?, ?, ?, ?, 'XTR')",
    id,
    userId,
    sku,
    amountXtr,
  );
  const order = await getPaymentOrder(env, id);
  if (!order) throw new Error("payment order insert failed");
  return order;
}

export async function listPaymentOrders(env: Env, userId: number, limit = 20): Promise<Array<Record<string, unknown>>> {
  return all<Record<string, unknown>>(
    env,
    `SELECT id AS order_id, sku, amount_xtr, currency, status, created_at, delivered_at
       FROM game_payment_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    userId,
    Math.max(1, Math.min(50, limit)),
  );
}

export async function getPaymentOrder(env: Env, orderId: string): Promise<PaymentOrder | null> {
  return first<PaymentOrder>(
    env,
    `SELECT id, user_id, sku, amount_xtr, currency, status, charge_id,
            created_at, updated_at, paid_at, delivered_at
       FROM game_payment_orders WHERE id = ?`,
    orderId,
  );
}

/**
 * Idempotent delivery for the bot's successful_payment handler. The order is
 * claimed first, so two confirmations cannot both grant the pack.
 */
export async function deliverPaymentOrder(
  env: Env,
  args: { orderId: string; userId: number; chargeId: string; amount: number; currency: string },
): Promise<DeliveryResult> {
  if (!Number.isFinite(args.userId) || args.userId <= 0) return { ok: false, error: "order_not_found" };
  const order = await getPaymentOrder(env, args.orderId);
  if (!order || Number(order.user_id) !== args.userId) return { ok: false, error: "order_not_found" };
  if (order.charge_id && order.charge_id !== args.chargeId) return { ok: false, error: "charge_conflict" };
  if (order.status === "delivered") return { ok: true, order, already: true };
  if (Number(order.amount_xtr) !== args.amount || order.currency !== args.currency) {
    return { ok: false, error: "amount_mismatch" };
  }
  const product = paymentProduct(order.sku);
  if (!product) return { ok: false, error: "unknown_sku" };

  await getOrCreateMetaProfile(env, args.userId);
  let claimed = 0;
  try {
    claimed = await run(
      env,
      `UPDATE game_payment_orders
          SET status = 'delivering', charge_id = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?
          AND (
            status IN ('pending', 'paid')
            OR (status = 'delivering' AND charge_id = ? AND updated_at < datetime('now', '-5 minutes'))
          )`,
      args.chargeId,
      args.orderId,
      args.userId,
      args.chargeId,
    );
  } catch {
    // The unique charge index rejected a charge already used by another order.
    return { ok: false, error: "charge_conflict" };
  }
  if (!claimed) {
    const current = await getPaymentOrder(env, args.orderId);
    if (current?.status === "delivered") return { ok: true, order: current, already: true };
    return { ok: false, error: "order_busy" };
  }

  try {
    await grantPurchaseEntitlements(env, args.userId, product);
    const stmts: D1PreparedStatement[] = [];
    if (product.tugriki > 0) {
      stmts.push(stmt(
        env,
        "UPDATE player_meta SET tugriki = MAX(0, tugriki + ?), tugriki_paid = MAX(0, tugriki_paid + ?), updated_at = CURRENT_TIMESTAMP WHERE user_id = ?",
        product.tugriki,
        product.tugriki,
        args.userId,
      ));
    }
    stmts.push(stmt(
      env,
      `UPDATE game_payment_orders
          SET status = 'delivered', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP),
              delivered_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'delivering'`,
      args.orderId,
    ));
    await batch(env, stmts);
  } catch (e) {
    // The claim stays in `delivering`; a retry after the grace period resumes it.
    console.error("payment delivery:", e);
    return { ok: false, error: "delivery_failed" };
  }
  const delivered = await getPaymentOrder(env, args.orderId);
  return delivered ? { ok: true, order: delivered, already: false } : { ok: false, error: "order_not_found" };
}

export async function refundPaymentOrder(
  env: Env,
  args: { orderId: string; chargeId: string; reason?: string },
): Promise<{ ok: true; order: PaymentOrder; already: boolean } | { ok: false; error: string }> {
  const order = await getPaymentOrder(env, args.orderId);
  if (!order) return { ok: false, error: "order_not_found" };
  if (order.charge_id && order.charge_id !== args.chargeId) return { ok: false, error: "charge_conflict" };
  if (order.status === "refunded") return { ok: true, order, already: true };
  if (order.status !== "delivered") return { ok: false, error: "not_refundable" };
  const product = paymentProduct(order.sku);
  if (!product) return { ok: false, error: "unknown_sku" };

  try {
    const stmts: D1PreparedStatement[] = [];
    if (product.tugriki > 0) {
      stmts.push(stmt(
        env,
        `UPDATE player_meta
            SET tugriki = MAX(0, tugriki - ?),
                tugriki_paid = MAX(0, MIN(tugriki_paid - ?, MAX(0, tugriki - ?))),
                updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ?
            AND EXISTS (SELECT 1 FROM game_payment_orders WHERE id = ? AND status = 'delivered')`,
        product.tugriki,
        product.tugriki,
        product.tugriki,
        order.user_id,
        args.orderId,
      ));
    }
    stmts.push(stmt(
      env,
      `UPDATE game_payment_orders
          SET status = 'refunded', updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'delivered'`,
      args.orderId,
    ));
    await batch(env, stmts);
  } catch (e) {
    console.error("payment refund:", e);
    return { ok: false, error: "refund_failed" };
  }
  await revokePurchaseEntitlements(env, order.user_id, product).catch((err) => console.error("entitlement revoke:", err));
  const refunded = await getPaymentOrder(env, args.orderId);
  return refunded ? { ok: true, order: refunded, already: false } : { ok: false, error: "order_not_found" };
}
