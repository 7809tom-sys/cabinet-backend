import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (relative: string) => readFileSync(resolve(process.cwd(), relative), "utf8");

describe("coupon checkout wiring", () => {
  it("prices the coupon from the server subtotal and records it on the order", () => {
    const orders = source("server/routers/orders.ts");
    expect(orders).toContain("couponCode: z.string().trim().max(64).optional()");
    expect(orders).toContain("evaluateCoupon(couponRow ? {");
    expect(orders).toContain("subtotalCents: Math.round(total * 100)");
    expect(orders).toContain("affiliateId,");
    expect(orders).toContain("discountAmount: orderDiscountCents > 0");
    expect(orders).toContain("couponCode: appliedCoupon?.code ?? null");
    expect(orders).toContain("That coupon has reached its usage limit.");
  });

  it("calculates tax after the coupon, not on the undiscounted total", () => {
    const orders = source("server/routers/orders.ts");
    expect(orders).toContain("const discountedMerchandise = Math.max(0, total - orderDiscountCents / 100)")
    expect(orders).toContain("const orderDiscountCents = couponDiscountCents + (autoDesignCredit?.creditCents ?? 0)");
    expect(orders).toContain("const calculatedTax = taxState ? calcSalesTax(discountedMerchandise, taxState) : null");
    expect(orders).not.toContain("const calculatedTax = taxState ? calcSalesTax(total, taxState)");
  });

  it("carries the discount into Stripe, Authorize.net, payment links, and customer tracking", () => {
    const stripe = source("server/stripe.ts");
    expect(stripe).toContain("stripe.coupons.create({");
    expect(stripe).toContain("discounts.push({ coupon: coupon.id })");
    expect(stripe).toContain("...(discounts.length > 0 ? { discounts } : {})");

    const orders = source("server/routers/orders.ts");
    expect(orders).toContain("discountCents: partial ? 0 : amounts.discountCents");
    expect(orders).toContain("amountCents: merchandiseCents - couponDiscountCents + verifiedFreightCents + salesTaxCents");

    const payments = source("server/routers/payments.ts");
    expect(payments).toContain("const merchandiseCents = grossMerchandiseCents - discountCents");

    const tracking = source("server/routers/orderTracking.ts");
    expect(tracking).toContain("discountCents: orderDiscountCents");

    const email = source("server/lib/orderPaymentLinkEmail.ts");
    expect(email).toContain('if (amounts.discountCents > 0) lines.push({ label: "Discount"');
  });
});
