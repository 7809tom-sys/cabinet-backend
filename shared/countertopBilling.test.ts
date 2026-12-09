import { describe, expect, it } from "vitest";
import {
  COUNTERTOP_BILLING_STATES,
  countertopAmountsForOrder,
  countertopTotalCents,
  isCountertopOrderLine,
  normalizeCountertopStateCode,
  orderAmountsDueNow,
  resolveCountertopStatus,
} from "./countertopBilling";

const cabinet = { productKind: null, category: null, description: "3 drawer base", qty: 1, linePrice: 1000 };
const slab = { productKind: "surface", category: "Quartz Slabs (Countertops)", description: "Calacatta quartz slab", qty: 2, linePrice: 1200 };

describe("countertop billing by delivery state", () => {
  it("lists every state, each starting unticked (no default ticks live here)", () => {
    expect(COUNTERTOP_BILLING_STATES.length).toBeGreaterThanOrEqual(50);
    expect(COUNTERTOP_BILLING_STATES.find((row) => row.code === "FL")?.name).toBe("Florida");
  });

  it("reads state codes and names, and nothing else", () => {
    expect(normalizeCountertopStateCode("fl")).toBe("FL");
    expect(normalizeCountertopStateCode("Florida")).toBe("FL");
    expect(normalizeCountertopStateCode("ZZ")).toBeNull();
    expect(normalizeCountertopStateCode("")).toBeNull();
  });

  it("classifies countertop lines the same way the shipping rules do", () => {
    expect(isCountertopOrderLine(slab)).toBe(true);
    expect(isCountertopOrderLine(cabinet)).toBe(false);
    expect(isCountertopOrderLine({ productKind: "hardware", description: "countertop bracket", qty: 1 })).toBe(false);
  });

  it("returns null for an order without a countertop", () => {
    expect(countertopAmountsForOrder({ lineItems: [cabinet], totalAmount: 1000 })).toBeNull();
    expect(resolveCountertopStatus(null, null)).toBeNull();
  });

  it("holds the Florida $50 per slab shipping with the countertop", () => {
    const amounts = countertopAmountsForOrder({
      lineItems: [cabinet, slab],
      totalAmount: 2200,
      deliveryMethod: "ship",
      shippingState: "FL",
      zip: "33101",
    })!;
    expect(amounts.merchandiseCents).toBe(120000);
    expect(amounts.slabCount).toBe(2);
    expect(amounts.shippingCents).toBe(10000);
  });

  it("holds no shipping outside Florida, where countertop shipping is still an estimate", () => {
    const amounts = countertopAmountsForOrder({
      lineItems: [cabinet, slab], totalAmount: 2200, deliveryMethod: "ship", shippingState: "GA", zip: "30301",
    })!;
    expect(amounts.shippingCents).toBe(0);
  });

  it("holds no shipping on a pickup order, even in Florida", () => {
    const amounts = countertopAmountsForOrder({
      lineItems: [cabinet, slab], totalAmount: 2200, deliveryMethod: "pickup", shippingState: "FL", zip: "33101",
    })!;
    expect(amounts.shippingCents).toBe(0);
  });

  it("splits tax so the two payments add up to the order's tax exactly", () => {
    // FL combined rate in the shared table; whatever it is, the split must sum.
    const order = {
      lineItems: [cabinet, slab], totalAmount: 2200, taxAmount: 154, taxState: "FL",
      deliveryMethod: "ship", shippingState: "FL", zip: "33101",
    };
    const amounts = countertopAmountsForOrder(order)!;
    const due = orderAmountsDueNow({ merchandiseCents: 220000, discountCents: 0, freightCents: 30000, taxCents: 15400 }, "pending", amounts);
    expect(due.taxCents + amounts.taxCents).toBe(15400);
    expect(due.merchandiseCents).toBe(100000);
    expect(due.freightCents).toBe(20000);
  });

  it("takes the discount off the rest of the order first", () => {
    const amounts = countertopAmountsForOrder({ lineItems: [cabinet, slab], totalAmount: 2200, discountCents: 30000 })!;
    expect(amounts.discountCents).toBe(0);
    const large = countertopAmountsForOrder({ lineItems: [cabinet, slab], totalAmount: 2200, discountCents: 150000 })!;
    expect(large.discountCents).toBe(50000);
    const due = orderAmountsDueNow({ merchandiseCents: 220000, discountCents: 150000, freightCents: 0, taxCents: 0 }, "pending", large);
    expect(due.merchandiseCents - due.discountCents).toBe(0);
    expect(countertopTotalCents(large)).toBe(70000);
  });

  it("treats an order without a stored decision as pending, so nothing is charged by accident", () => {
    const amounts = countertopAmountsForOrder({ lineItems: [slab], totalAmount: 1200 });
    expect(resolveCountertopStatus(undefined, amounts)).toBe("pending");
    expect(resolveCountertopStatus("billed", amounts)).toBe("billed");
  });

  it("charges the countertop with the order only when it is billed", () => {
    const amounts = countertopAmountsForOrder({ lineItems: [cabinet, slab], totalAmount: 2200 })!;
    const full = { merchandiseCents: 220000, discountCents: 0, freightCents: 5000, taxCents: 0 };
    expect(orderAmountsDueNow(full, "billed", amounts)).toEqual(full);
    expect(orderAmountsDueNow(full, "pending", amounts).merchandiseCents).toBe(100000);
    expect(orderAmountsDueNow(full, "paid", amounts).merchandiseCents).toBe(100000);
  });
});
