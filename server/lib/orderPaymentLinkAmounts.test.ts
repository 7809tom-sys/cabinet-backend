import { describe, expect, it } from "vitest";
import { orderPaymentLinkAmounts, paymentLinkTotalCents } from "./orderPaymentLinkAmounts";

describe("payment link amount", () => {
  it("adds merchandise, quoted freight, and tax in cents", () => {
    const amounts = orderPaymentLinkAmounts({
      totalAmount: "644.24",
      freightQuoteCents: 80122,
      taxAmount: "45.16",
      deliveryMethod: "ship",
    });
    expect(amounts).toEqual({ merchandiseCents: 64424, freightCents: 80122, taxCents: 4516 });
    expect(paymentLinkTotalCents(amounts)).toBe(149062);
  });

  it("never charges freight on a pickup order", () => {
    const amounts = orderPaymentLinkAmounts({
      totalAmount: 644.24,
      freightQuoteCents: 80122,
      taxAmount: 45.16,
      deliveryMethod: "pickup",
    });
    expect(amounts.freightCents).toBe(0);
    expect(paymentLinkTotalCents(amounts)).toBe(68940);
  });

  it("treats missing or invalid values as zero", () => {
    expect(orderPaymentLinkAmounts({})).toEqual({ merchandiseCents: 0, freightCents: 0, taxCents: 0 });
    expect(orderPaymentLinkAmounts({
      totalAmount: "not a number",
      freightQuoteCents: Number.NaN,
      taxAmount: null,
      deliveryMethod: null,
    })).toEqual({ merchandiseCents: 0, freightCents: 0, taxCents: 0 });
  });
});
