/**
 * What a payment link collects for one order.
 *
 * order_requests.totalAmount is the merchandise subtotal, not the grand total.
 * Normal checkout also charges the quoted freight (zero when the customer picks
 * up) and sales tax, so a payment link that used totalAmount alone would leave
 * the order underpaid. An admin-issued coupon is an order-level discount kept
 * in order_request_commerce_snapshots.discountAmount; it comes off merchandise
 * before tax and is never baked into a line price. Both the link and the
 * affiliate order card use this one calculation so the amount quoted on screen
 * is the amount Stripe charges.
 */
export type PaymentLinkAmounts = {
  merchandiseCents: number;
  /** Order-level discount (coupon or manual) in cents. */
  discountCents: number;
  freightCents: number;
  taxCents: number;
};

type AmountSource = {
  totalAmount?: unknown;
  discountCents?: unknown;
  freightQuoteCents?: unknown;
  taxAmount?: unknown;
  deliveryMethod?: string | null;
};

function dollarsToCents(value: unknown): number {
  const cents = Math.round(Number(value ?? 0) * 100);
  return Number.isFinite(cents) && cents > 0 ? cents : 0;
}

function wholeCents(value: unknown): number {
  const cents = Math.round(Number(value ?? 0));
  return Number.isFinite(cents) && cents > 0 ? cents : 0;
}

export function orderPaymentLinkAmounts(order: AmountSource): PaymentLinkAmounts {
  const merchandiseCents = dollarsToCents(order.totalAmount);
  return {
    merchandiseCents,
    discountCents: Math.min(merchandiseCents, wholeCents(order.discountCents)),
    // freightQuoteCents is already cents. Pickup never charges freight.
    freightCents: order.deliveryMethod === "pickup" ? 0 : wholeCents(order.freightQuoteCents),
    taxCents: dollarsToCents(order.taxAmount),
  };
}

export function paymentLinkTotalCents(amounts: PaymentLinkAmounts): number {
  return Math.max(
    0,
    amounts.merchandiseCents - amounts.discountCents + amounts.freightCents + amounts.taxCents,
  );
}

export type ResolvedPaymentLinkAmount =
  | { ok: true; fullCents: number; paymentCents: number; partial: boolean }
  | { ok: false; reason: "no_total" | "invalid_amount" | "exceeds_due" };

/**
 * The amount the link will actually collect. Omitted means the full amount
 * due; an explicit amount may be lower for a partial payment but never higher.
 * Amounts are integer cents throughout so the email, the card and Stripe agree.
 */
export function resolvePaymentLinkAmount(
  amounts: PaymentLinkAmounts,
  requestedCents?: number | null,
): ResolvedPaymentLinkAmount {
  const fullCents = paymentLinkTotalCents(amounts);
  if (!Number.isFinite(fullCents) || fullCents <= 0) return { ok: false, reason: "no_total" };
  if (requestedCents == null) {
    return { ok: true, fullCents, paymentCents: fullCents, partial: false };
  }
  if (!Number.isInteger(requestedCents) || requestedCents <= 0) {
    return { ok: false, reason: "invalid_amount" };
  }
  if (requestedCents > fullCents) return { ok: false, reason: "exceeds_due" };
  return {
    ok: true,
    fullCents,
    paymentCents: requestedCents,
    partial: requestedCents < fullCents,
  };
}
