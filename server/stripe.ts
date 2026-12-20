/**
 * Stripe integration helpers for Old Guys Cabinetry.
 * Checkout sessions are created server-side; the frontend opens the Stripe-hosted
 * checkout page in a new tab. Webhooks update order payment status.
 */

import Stripe from "stripe";
import { getDb } from "./db";
import { orderRequests } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { requireStripeCredentials } from "./stripeConfig";
import { createHardwareCommissionSnapshot } from "./lib/hardwareCommissionSnapshot";
import { onOrderPaid } from "./lib/orderSideEffects";
import { buildHostedCheckoutPaymentFields, checkoutSessionMetadata } from "./stripePaymentRecords";

// ─── Stripe client ────────────────────────────────────────────────────────────

export function getStripe(): Stripe {
  const credentials = requireStripeCredentials();
  return new Stripe(credentials.secretKey, { apiVersion: "2026-06-24.dahlia" });
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CheckoutLineItem {
  description: string;
  quantity: number;
  unitPriceCents: number; // in cents
  platformSku?: string;
}

export interface CreateCheckoutInput {
  orderId: number;
  orderNumber: string;
  lineItems: CheckoutLineItem[];
  customerEmail?: string;
  customerName?: string;
  userId: number;
  affiliateId?: number | null;
  /** Order-level coupon discount, in cents. Zero or omitted charges full price. */
  discountCents?: number;
  couponCode?: string | null;
  successUrl: string;
  cancelUrl: string;
  /** A Stripe coupon id the admin picked. Omit to leave promotion codes off. */
  couponId?: string | null;
}

// ─── Create Checkout Session ──────────────────────────────────────────────────

export async function createCheckoutSession(
  input: CreateCheckoutInput
): Promise<{ url: string; sessionId: string }> {
  const stripe = getStripe();

  const stripeLineItems: Stripe.Checkout.SessionCreateParams.LineItem[] =
    input.lineItems.map((item) => ({
      price_data: {
        currency: "usd",
        unit_amount: item.unitPriceCents,
        product_data: {
          name: item.description,
          ...(item.platformSku ? { metadata: { sku: item.platformSku } } : {}),
        },
      },
      quantity: item.quantity,
    }));

  const metadata = checkoutSessionMetadata({
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    userId: input.userId,
    customerEmail: input.customerEmail,
    customerName: input.customerName,
    affiliateId: input.affiliateId,
  });
  // receipt_email sends a live-mode receipt even when Dashboard receipt emails
  // are off. invoice_creation stores a Stripe invoice for the same payment.
  // Test mode still does not email either of them.
  const receiptFields = buildHostedCheckoutPaymentFields({
    customerEmail: input.customerEmail,
    orderNumber: input.orderNumber,
    metadata,
  });
  // Stripe has no negative line items. An order-level coupon becomes a
  // one-time Stripe coupon on the session, so the hosted page and the receipt
  // both show the same discount the order already recorded.
  const lineSubtotalCents = input.lineItems.reduce(
    (sum, item) => sum + item.unitPriceCents * item.quantity,
    0,
  );
  const discountCents = Math.min(
    Math.max(0, Math.round(input.discountCents ?? 0)),
    lineSubtotalCents,
  );
  const discounts: Stripe.Checkout.SessionCreateParams.Discount[] = [];
  if (discountCents > 0) {
    const coupon = await stripe.coupons.create({
      amount_off: discountCents,
      currency: "usd",
      duration: "once",
      name: input.couponCode ? `Coupon ${input.couponCode}` : `Order ${input.orderNumber} discount`,
      metadata: {
        orderId: String(input.orderId),
        orderNumber: input.orderNumber,
        ...(input.couponCode ? { couponCode: input.couponCode } : {}),
      },
    });
    discounts.push({ coupon: coupon.id });
  }
  // A Stripe coupon chosen on the payment-link dialog is a second discount,
  // not a replacement for the coupon already saved on the order.
  if (input.couponId?.trim()) {
    discounts.push({ coupon: input.couponId.trim() });
  }
  const session = await stripe.checkout.sessions.create({
    ui_mode: "hosted_page",
    mode: "payment",
    client_reference_id: String(input.userId),
    customer_email: input.customerEmail,
    billing_address_collection: "auto",
    phone_number_collection: { enabled: false },
    automatic_tax: { enabled: false },
    // Stripe rejects a session that sends both discounts and allow_promotion_codes.
    ...(discounts.length > 0 ? { discounts } : {}),
    ...(discounts.length === 0 ? { allow_promotion_codes: false as const } : {}),
    submit_type: "auto",
    integration_identifier: "hosted_web_0001",
    origin_context: "web",
    line_items: stripeLineItems,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    metadata,
    ...receiptFields,
  });

  if (!session.url) {
    throw new Error("Stripe did not return a checkout URL");
  }

  // Persist the session ID on the active order request so the webhook can look
  // it up. `orders` is a retired aggregate path and is deliberately not used
  // by Cart → Order Review → payment.
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(orderRequests)
    .set({ stripeSessionId: session.id })
    .where(eq(orderRequests.id, input.orderId));

  return { url: session.url, sessionId: session.id };
}

// ─── Fulfill a paid order ─────────────────────────────────────────────────────

export async function fulfillOrder(
  sessionId: string,
  paymentIntentId: string | null
): Promise<number | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(orderRequests)
    .set({
      status: "confirmed",
      orderRailStatus: "affiliate_review",
      stripePaymentIntentId: paymentIntentId ?? undefined,
      paidAt: new Date(),
    })
    .where(eq(orderRequests.stripeSessionId, sessionId));
  const [paidOrder] = await db
    .select({ id: orderRequests.id })
    .from(orderRequests)
    .where(eq(orderRequests.stripeSessionId, sessionId))
    .limit(1);
  if (!paidOrder) return null;
  await createHardwareCommissionSnapshot(paidOrder.id);
  try {
    await onOrderPaid(paidOrder.id);
  } catch (error) {
    console.error(`[OrderCrm] Paid order ${paidOrder.id} was saved, but the CRM and distributor follow-up failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return paidOrder.id;
}

// ─── Countertop balance checkout ──────────────────────────────────────────────
// A countertop pending confirmation is charged on its own once the price and
// shipping are confirmed. This session is deliberately NOT tagged like an
// order payment: no order_id / order_number metadata and purpose
// "countertop_balance", so the order webhook, payment_intent.succeeded and the
// Stripe history sync never mark the whole order paid from it, and the order's
// own stripeSessionId is left alone.

export const COUNTERTOP_BALANCE_PURPOSE = "countertop_balance";

export function countertopBalanceMetadata(input: { orderId: number; orderNumber: string }): Record<string, string> {
  return {
    purpose: COUNTERTOP_BALANCE_PURPOSE,
    countertop_order_id: String(input.orderId),
    countertop_order_number: input.orderNumber,
  };
}

export async function createCountertopBalanceSession(input: {
  orderId: number;
  orderNumber: string;
  lineItems: CheckoutLineItem[];
  discountCents?: number;
  customerEmail?: string;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ url: string; sessionId: string }> {
  const stripe = getStripe();
  const metadata = countertopBalanceMetadata(input);
  const lineSubtotalCents = input.lineItems.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const discountCents = Math.min(Math.max(0, Math.round(input.discountCents ?? 0)), lineSubtotalCents);
  const discounts: Stripe.Checkout.SessionCreateParams.Discount[] = [];
  if (discountCents > 0) {
    const coupon = await stripe.coupons.create({
      amount_off: discountCents,
      currency: "usd",
      duration: "once",
      name: `Order ${input.orderNumber} countertop discount`,
      metadata,
    });
    discounts.push({ coupon: coupon.id });
  }
  const receiptEmail = input.customerEmail?.trim() || "";
  const description = `Old Guys Cabinetry order ${input.orderNumber} — countertop`;
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: receiptEmail || undefined,
    billing_address_collection: "auto",
    automatic_tax: { enabled: false },
    ...(discounts.length > 0 ? { discounts } : { allow_promotion_codes: false as const }),
    line_items: input.lineItems.map((item) => ({
      price_data: {
        currency: "usd",
        unit_amount: item.unitPriceCents,
        product_data: { name: item.description, ...(item.platformSku ? { metadata: { sku: item.platformSku } } : {}) },
      },
      quantity: item.quantity,
    })),
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    metadata,
    payment_intent_data: {
      description,
      metadata,
      ...(receiptEmail ? { receipt_email: receiptEmail } : {}),
    },
  });
  if (!session.url) throw new Error("Stripe did not return a checkout URL");
  return { url: session.url, sessionId: session.id };
}
