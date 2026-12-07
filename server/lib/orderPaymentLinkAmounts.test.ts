import { describe, expect, it } from "vitest";
import {
  orderPaymentLinkAmounts,
  paymentLinkTotalCents,
  resolvePaymentLinkAmount,
} from "./orderPaymentLinkAmounts";

describe("payment link amount", () => {
  it("adds merchandise, quoted freight, and tax in cents", () => {
    const amounts = orderPaymentLinkAmounts({
      totalAmount: "644.24",
      freightQuoteCents: 80122,
      taxAmount: "45.16",
      deliveryMethod: "ship",
    });
    expect(amounts).toEqual({ merchandiseCents: 64424, discountCents: 0, freightCents: 80122, taxCents: 4516 });
    expect(paymentLinkTotalCents(amounts)).toBe(149062);
  });

  it("subtracts an order-level coupon discount before freight and tax", () => {
    const amounts = orderPaymentLinkAmounts({
      totalAmount: "644.24",
      discountCents: 6442,
      freightQuoteCents: 80122,
      taxAmount: "45.16",
      deliveryMethod: "ship",
    });
    expect(amounts).toEqual({ merchandiseCents: 64424, discountCents: 6442, freightCents: 80122, taxCents: 4516 });
    expect(paymentLinkTotalCents(amounts)).toBe(142620);
  });

  it("never discounts more than the merchandise subtotal", () => {
    const amounts = orderPaymentLinkAmounts({
      totalAmount: 100,
      discountCents: 99999,
      freightQuoteCents: 0,
      taxAmount: 0,
      deliveryMethod: "pickup",
    });
    expect(amounts.discountCents).toBe(10000);
    expect(paymentLinkTotalCents(amounts)).toBe(0);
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
    expect(orderPaymentLinkAmounts({})).toEqual({ merchandiseCents: 0, discountCents: 0, freightCents: 0, taxCents: 0 });
    expect(orderPaymentLinkAmounts({
      totalAmount: "not a number",
      freightQuoteCents: Number.NaN,
      taxAmount: null,
      deliveryMethod: null,
    })).toEqual({ merchandiseCents: 0, discountCents: 0, freightCents: 0, taxCents: 0 });
  });
});

describe("payment link amount override", () => {
  const amounts = { merchandiseCents: 64424, discountCents: 0, freightCents: 80122, taxCents: 4516 };

  it("defaults to the full amount due", () => {
    expect(resolvePaymentLinkAmount(amounts)).toEqual({
      ok: true,
      fullCents: 149062,
      paymentCents: 149062,
      partial: false,
    });
  });

  it("accepts a lower partial amount", () => {
    expect(resolvePaymentLinkAmount(amounts, 50000)).toEqual({
      ok: true,
      fullCents: 149062,
      paymentCents: 50000,
      partial: true,
    });
  });

  it("refuses a zero, negative, fractional, or above-total amount", () => {
    expect(resolvePaymentLinkAmount(amounts, 0)).toEqual({ ok: false, reason: "invalid_amount" });
    expect(resolvePaymentLinkAmount(amounts, -1)).toEqual({ ok: false, reason: "invalid_amount" });
    expect(resolvePaymentLinkAmount(amounts, 100.5)).toEqual({ ok: false, reason: "invalid_amount" });
    expect(resolvePaymentLinkAmount(amounts, 149063)).toEqual({ ok: false, reason: "exceeds_due" });
  });

  it("refuses an order with no payable total", () => {
    expect(resolvePaymentLinkAmount({ merchandiseCents: 0, discountCents: 0, freightCents: 0, taxCents: 0 }))
      .toEqual({ ok: false, reason: "no_total" });
  });
});
