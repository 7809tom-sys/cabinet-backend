/**
 * Countertop billing by delivery state (Tom, Dec 9 2026).
 *
 * Default for every state, Florida included: the countertop is a separate
 * quote. Checkout shows its price as an estimate, and the order payment leaves
 * out the countertop, its shipping and the sales tax on it until the price is
 * confirmed. The team then charges it on its own (admin countertop payment link).
 *
 * An admin can tick a state ("Bill the countertop automatically with the
 * order"). Orders delivered to a ticked state include the countertop and its
 * shipping in the Stripe payment, as before. Every state starts unticked.
 *
 * This file is pure so the server, the receipt and the checkout page all use
 * one calculation. The server is authoritative for what Stripe charges.
 *
 * The same file lives in cabinet-frontend and cabinet-backend under shared/;
 * keep the two copies identical.
 */
import { quoteShippingByRules, shippingCategoryForItem, type ShippingItemInput } from "./shippingRules";
import { calcSalesTax, US_STATE_TAX_RATES } from "./usSalesTax";

export const COUNTERTOP_AUTO_BILL_LABEL = "Bill the countertop automatically with the order";

export const COUNTERTOP_PENDING_COPY =
  "Countertop price is an estimate. You are not billed for the countertop until it is confirmed.";

export type CountertopBillingStatus = "billed" | "pending" | "paid";

export const COUNTERTOP_STATUS_LABEL: Record<CountertopBillingStatus, string> = {
  billed: "Countertop: billed with this order",
  pending: "Countertop: pending confirmation, not billed yet",
  paid: "Countertop: confirmed and paid separately",
};

/** Every state an admin can tick, in display order (50 states and DC). */
export const COUNTERTOP_BILLING_STATES: ReadonlyArray<{ code: string; name: string }> =
  US_STATE_TAX_RATES.map((row) => ({ code: row.code, name: row.name }));

const STATE_CODES = new Set(COUNTERTOP_BILLING_STATES.map((row) => row.code));
const STATE_BY_NAME = new Map(COUNTERTOP_BILLING_STATES.map((row) => [row.name.toUpperCase(), row.code]));

/** "fl", "FL" and "Florida" all read as FL. Anything else is null. */
export function normalizeCountertopStateCode(value: string | null | undefined): string | null {
  const text = (value ?? "").trim().toUpperCase();
  if (!text) return null;
  if (STATE_CODES.has(text)) return text;
  return STATE_BY_NAME.get(text) ?? null;
}

export type CountertopOrderLine = {
  productKind?: string | null;
  category?: string | null;
  description?: string | null;
  qty?: number | null;
  linePrice?: number | null;
};

function shippingItem(line: CountertopOrderLine): ShippingItemInput {
  return {
    productKind: line.productKind ?? null,
    category: line.category ?? null,
    name: line.description ?? null,
    qty: Math.max(1, Math.floor(Number(line.qty) || 1)),
  };
}

/** The same classification the shipping rules use, so one line is never a countertop in one place and not in another. */
export function isCountertopOrderLine(line: CountertopOrderLine): boolean {
  return shippingCategoryForItem(shippingItem(line)) === "countertops";
}

function dollarsToCents(value: unknown): number {
  const cents = Math.round(Number(value ?? 0) * 100);
  return Number.isFinite(cents) && cents > 0 ? cents : 0;
}

function wholeCents(value: unknown): number {
  const cents = Math.round(Number(value ?? 0));
  return Number.isFinite(cents) && cents > 0 ? cents : 0;
}

/** What the countertop part of an order comes to. All integer cents. */
export type CountertopAmounts = {
  merchandiseCents: number;
  /** The part of the order-level discount that does not fit on the rest of the order. */
  discountCents: number;
  /** Florida $50 per slab when shipped; zero where countertop shipping is still an estimate. */
  shippingCents: number;
  taxCents: number;
  slabCount: number;
};

export function countertopTotalCents(amounts: CountertopAmounts): number {
  return Math.max(0, amounts.merchandiseCents - amounts.discountCents + amounts.shippingCents + amounts.taxCents);
}

export type CountertopOrderSource = {
  lineItems?: readonly CountertopOrderLine[] | null;
  /** order_requests.totalAmount: the merchandise subtotal in dollars. */
  totalAmount?: unknown;
  /** Order-level discount in cents. */
  discountCents?: unknown;
  /** order_requests.taxAmount in dollars. */
  taxAmount?: unknown;
  taxState?: string | null;
  deliveryMethod?: string | null;
  shippingState?: string | null;
  zip?: string | null;
};

/**
 * The countertop share of an order, or null when the order has no countertop.
 *
 * The order-level discount comes off the rest of the order first, so the
 * payment taken now is never pushed below zero by a discount meant for the
 * whole order. Tax on the countertop is the stored order tax minus the tax on
 * what is charged now, so the two payments add up to the order's tax exactly.
 */
export function countertopAmountsForOrder(order: CountertopOrderSource): CountertopAmounts | null {
  const lines = order.lineItems ?? [];
  const countertopLines = lines.filter(isCountertopOrderLine);
  if (countertopLines.length === 0) return null;

  const merchandiseCents = countertopLines.reduce((sum, line) => sum + dollarsToCents(line.linePrice), 0);
  const orderMerchandiseCents = Math.max(dollarsToCents(order.totalAmount), merchandiseCents);
  const otherMerchandiseCents = orderMerchandiseCents - merchandiseCents;
  const orderDiscountCents = Math.min(orderMerchandiseCents, wholeCents(order.discountCents));
  const discountOnOtherCents = Math.min(orderDiscountCents, otherMerchandiseCents);
  const discountCents = orderDiscountCents - discountOnOtherCents;

  let shippingCents = 0;
  let slabCount = 0;
  const quote = quoteShippingByRules(lines.map(shippingItem), {
    state: order.shippingState ?? order.taxState ?? "",
    zip: order.zip ?? "",
  });
  const countertopQuote = quote.categories.find((row) => row.category === "countertops");
  slabCount = countertopQuote?.slabCount ?? 0;
  if (order.deliveryMethod !== "pickup" && countertopQuote?.path === "fixed") {
    shippingCents = countertopQuote.feeCents ?? 0;
  }

  const orderTaxCents = dollarsToCents(order.taxAmount);
  let taxCents = 0;
  if (orderTaxCents > 0) {
    const taxNow = order.taxState
      ? calcSalesTax((otherMerchandiseCents - discountOnOtherCents) / 100, order.taxState)
      : null;
    const taxNowCents = taxNow ? Math.round(taxNow.taxAmount * 100) : orderTaxCents;
    taxCents = Math.min(orderTaxCents, Math.max(0, orderTaxCents - taxNowCents));
  }

  return { merchandiseCents, discountCents, shippingCents, taxCents, slabCount };
}

export type OrderChargeAmounts = {
  merchandiseCents: number;
  discountCents: number;
  freightCents: number;
  taxCents: number;
};

/**
 * The status to act on. An order with a countertop but no stored decision (an
 * order placed before the setting existed, or before its SQL was run) is
 * pending: no countertop is charged by accident.
 */
export function resolveCountertopStatus(
  recorded: CountertopBillingStatus | null | undefined,
  countertop: CountertopAmounts | null,
): CountertopBillingStatus | null {
  if (!countertop) return null;
  return recorded ?? "pending";
}

/**
 * What the order payment collects now. Only a countertop billed with the order
 * is charged here; a pending one waits for confirmation, and a paid one was
 * charged on its own.
 */
export function orderAmountsDueNow(
  amounts: OrderChargeAmounts,
  status: CountertopBillingStatus | null,
  countertop: CountertopAmounts | null,
): OrderChargeAmounts {
  if (status == null || status === "billed" || !countertop) return amounts;
  return {
    merchandiseCents: Math.max(0, amounts.merchandiseCents - countertop.merchandiseCents),
    discountCents: Math.max(0, amounts.discountCents - countertop.discountCents),
    freightCents: Math.max(0, amounts.freightCents - countertop.shippingCents),
    taxCents: Math.max(0, amounts.taxCents - countertop.taxCents),
  };
}
