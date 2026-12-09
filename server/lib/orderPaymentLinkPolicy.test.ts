import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canSendOrderPaymentLink } from "./orderPaymentLinkPolicy";

const owner = (affiliateId: number) => ({ affiliateId, isOwner: true });

describe("who can send an order payment link", () => {
  it("lets an admin act on any order, including a house order", () => {
    expect(canSendOrderPaymentLink({ userRole: "admin", orderAffiliateId: 70, access: null })).toBe(true);
    expect(canSendOrderPaymentLink({ userRole: "admin", orderAffiliateId: null, access: null })).toBe(true);
    expect(canSendOrderPaymentLink({ userRole: "admin", orderAffiliateId: 80, access: owner(70) })).toBe(true);
  });

  it("lets a store owner act only on that store's order", () => {
    expect(canSendOrderPaymentLink({ userRole: "partner", orderAffiliateId: 70, access: owner(70) })).toBe(true);
    expect(canSendOrderPaymentLink({ userRole: "partner", orderAffiliateId: 80, access: owner(70) })).toBe(false);
    expect(canSendOrderPaymentLink({ userRole: "partner", orderAffiliateId: null, access: owner(70) })).toBe(false);
  });

  it("refuses a team member even with CRM access", () => {
    expect(canSendOrderPaymentLink({
      userRole: "partner",
      orderAffiliateId: 70,
      access: { affiliateId: 70, isOwner: false },
    })).toBe(false);
  });

  it("refuses a login with no store", () => {
    expect(canSendOrderPaymentLink({ userRole: "partner", orderAffiliateId: 70, access: null })).toBe(false);
    expect(canSendOrderPaymentLink({ userRole: "contractor", orderAffiliateId: 70, access: null })).toBe(false);
  });

  it("is wired into one shared payment-link route for both surfaces", () => {
    const source = readFileSync("server/routers/orders.ts", "utf8");
    expect(source).toContain("paymentLink: protectedProcedure");
    expect(source).toContain("adminPaymentLink: adminProcedure");
    expect(source).toContain("createOrderPaymentLink(ctx, input.id, input.amountCents, undefined,");
    expect(source).toContain("createOrderPaymentLink(ctx, input.id, input.amountCents, input.email,");
    expect(source).toContain("offerText: input.offerText");
    expect(source).toContain("couponId: input.couponId");
    expect(source).toContain("createOrderInvoicePdf(");
    expect(source).toContain("createOrderDesignPdf(");
    expect(source).toContain("recordPaymentLinkSend(");
    expect(source).toContain("logPaymentLinkEmailed(");
    expect(source).toContain("resolvePaymentLinkAmount(amounts, requestedCents)");
    expect(source).toContain("canSendOrderPaymentLink({");
    expect(source).toContain("composeOrderPaymentLinkEmail({");
    expect(source).toContain("sendAffiliateCustomerEmail(db,");
    expect(source).not.toContain("/orders?payment=success");
    const tracking = readFileSync("server/routers/orderTracking.ts", "utf8");
    expect(tracking).toContain("paidAt: order.paidAt");
    expect(tracking).toContain("amountDue,");
    // A countertop pending confirmation comes out of the amount due, the same
    // way it does on the payment link.
    expect(tracking).toContain("paymentLinkTotalCents(orderAmountsDueNow(orderPaymentLinkAmounts({");
  });
});
