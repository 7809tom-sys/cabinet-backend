import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (relative: string) => readFileSync(resolve(process.cwd(), relative), "utf8");

describe("active order Stripe Checkout", () => {
  it("keeps the minimal Stripe identifiers on the active order request", () => {
    const schema = source("drizzle/schema.ts");
    expect(schema).toContain('stripeSessionId: varchar("stripeSessionId", { length: 255 })');
    expect(schema).toContain('stripePaymentIntentId: varchar("stripePaymentIntentId", { length: 255 })');
    expect(schema).toContain('paidAt: timestamp("paidAt")');
    expect(schema).toContain('stripeSessionUnique: uniqueIndex("order_requests_stripe_session_uq").on(t.stripeSessionId)');
  });

  it("uses only a submitted order owned by the signed-in customer and server-persisted amounts", () => {
    const orders = source("server/routers/orders.ts");
    const stripeProcedure = orders.slice(orders.indexOf("createStripeCheckout:"));
    expect(stripeProcedure).toContain("createStripeCheckout: protectedProcedure");
    expect(stripeProcedure).toContain('order.userId !== ctx.user.id && ctx.user.role !== "admin"');
    expect(stripeProcedure).toContain('order.status !== "submitted"');
    expect(stripeProcedure).toContain('order.deliveryMethod === "ship" && !order.freightQuoteVerified');
    expect(stripeProcedure).toContain('description: "Sales tax"');
    expect(stripeProcedure).toContain("amountCents: merchandiseCents - couponDiscountCents + verifiedFreightCents + salesTaxCents");
    expect(stripeProcedure).toContain("discountCents: couponDiscountCents");
    expect(stripeProcedure).not.toContain('description: "Damage coverage"');
    expect(stripeProcedure).not.toContain('description: "Technology fee"');
    expect(stripeProcedure).not.toContain('description: "Card processing fee"');
    expect(stripeProcedure).not.toContain("computeFeeStack");
    expect(stripeProcedure).not.toContain("input.freightCents");
    expect(stripeProcedure).not.toContain("input.amountCents");
  });

  it("adds required Stripe metadata and persists the session on order_requests", () => {
    const stripe = source("server/stripe.ts");
    const records = source("server/stripePaymentRecords.ts");
    expect(stripe).toContain('import { orderRequests } from "../drizzle/schema"');
    expect(stripe).toContain("client_reference_id: String(input.userId)");
    expect(stripe).toContain("customer_email: input.customerEmail");
    expect(stripe).toContain("checkoutSessionMetadata(");
    expect(stripe).toContain("buildHostedCheckoutPaymentFields(");
    expect(stripe).toContain("affiliateId: input.affiliateId");
    expect(records).toContain("order_id: String(input.orderId)");
    expect(records).toContain('customer_email: input.customerEmail ?? ""');
    expect(records).toContain("affiliate_id:");
    expect(records).toContain("receipt_email: receiptEmail");
    expect(records).toContain("invoice_creation:");
    expect(stripe).toContain(".update(orderRequests)");
    expect(stripe).toContain("eq(orderRequests.stripeSessionId, sessionId)");
  });

  it("confirms an order only after a paid Stripe checkout webhook", () => {
    const webhook = source("server/stripeWebhook.ts");
    expect(webhook).toContain('session.payment_status === "paid"');
    expect(webhook).toContain('event.type === "checkout.session.async_payment_succeeded"');
    expect(webhook).toContain("await fulfillOrder(session.id, paymentIntentId)");
    expect(webhook).toContain("await recordStripeWebhookEvent(event,");
    expect(webhook).toContain('event.id.startsWith("evt_test_")');
  });

  it("allows zero verified freight only for the single temporary payment test item", () => {
    const orders = source("server/routers/orders.ts");
    expect(orders).toContain("isTemporaryOneDollarFreeShippingOrder(normalizedLines)");
    expect(orders).toContain('deliveryMethod === "ship" && nonHardwareOrderLines.length > 0 && hasOnlyTemporaryFreeShippingItems');
    expect(orders).toContain("freightQuoteVerified = true;");
    expect(orders).toContain('message: "Request a current shipping quote before submitting this order."');
  });
});
