/**
 * Shared, DB-free coupon rules.
 *
 * A coupon is an order-level discount on merchandise only. Freight and sales
 * tax are computed after the discount, and the coupon never rewrites a line's
 * stored price, so an existing freight quote still matches the order.
 *
 * All money here is integer cents. Percent coupons are stored in basis points
 * (1000 bps = 10%) so 12.5% cannot drift into a repeating decimal.
 */

export const COUPON_CODE_MAX_LENGTH = 64;

export type CouponDiscountType = "percent" | "fixed_amount";

/** The columns the pricing rules need. Router rows and test fixtures both fit. */
export type CouponRule = {
  id: number;
  code: string;
  label?: string | null;
  discountType: CouponDiscountType;
  /** Percent only. 1000 = 10%. */
  discountBps: number;
  /** Fixed amount only, in cents. */
  discountCents: number;
  /** Minimum merchandise subtotal before the coupon applies, in cents. */
  minSubtotalCents: number;
  maxUses: number | null;
  timesUsed: number;
  startsAt: Date | string | null;
  endsAt: Date | string | null;
  active: boolean;
  /** Null applies to every store; a number restricts it to that store. */
  affiliateId: number | null;
};

export type CouponEvaluationContext = {
  subtotalCents: number;
  /** The store the order belongs to. Null is the Old Guys Cabinetry house store. */
  affiliateId?: number | null;
  now?: Date;
};

export type CouponRejectionReason =
  | "invalid_code"
  | "inactive"
  | "not_started"
  | "expired"
  | "exhausted"
  | "wrong_store"
  | "minimum_not_met"
  | "no_discount";

export type CouponEvaluation =
  | {
      ok: true;
      coupon: CouponRule;
      amountOffCents: number;
      discountType: CouponDiscountType;
      discountBps: number;
      discountCents: number;
      minSubtotalCents: number;
      label: string;
    }
  | {
      ok: false;
      reason: CouponRejectionReason;
      message: string;
    };

const COUPON_MESSAGES: Record<CouponRejectionReason, string> = {
  invalid_code: "That coupon code isn't valid.",
  inactive: "That coupon is no longer active.",
  not_started: "That coupon isn't available yet.",
  expired: "That coupon has expired.",
  exhausted: "That coupon has reached its usage limit.",
  wrong_store: "That coupon isn't valid for this store.",
  minimum_not_met: "Your merchandise total is below this coupon's minimum.",
  no_discount: "That coupon doesn't take anything off this order.",
};

export function couponRejectionMessage(reason: CouponRejectionReason): string {
  return COUPON_MESSAGES[reason];
}

/**
 * Canonical coupon code: uppercase, no surrounding or embedded spaces, and only
 * letters, digits, hyphen, and underscore. An empty result is not a usable code.
 */
export function normalizeCouponCode(raw: string | null | undefined): string {
  return (raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, COUPON_CODE_MAX_LENGTH);
}

function toTime(value: Date | string | null | undefined): number | null {
  if (value == null) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/** Discount in cents for one subtotal. Never returns more than the subtotal. */
export function couponDiscountForSubtotal(
  coupon: Pick<CouponRule, "discountType" | "discountBps" | "discountCents">,
  subtotalCents: number,
): number {
  const subtotal = Number.isFinite(subtotalCents) ? Math.max(0, Math.round(subtotalCents)) : 0;
  if (subtotal <= 0) return 0;
  const raw = coupon.discountType === "percent"
    ? Math.round((subtotal * Math.max(0, coupon.discountBps)) / 10_000)
    : Math.max(0, Math.round(coupon.discountCents));
  return Math.min(subtotal, Math.max(0, raw));
}

/**
 * The one place a coupon is judged. The checkout preview and order submission
 * both call this, so the amount a shopper sees is the amount the server records.
 */
export function evaluateCoupon(
  coupon: CouponRule | null | undefined,
  context: CouponEvaluationContext,
): CouponEvaluation {
  if (!coupon) {
    return { ok: false, reason: "invalid_code", message: COUPON_MESSAGES.invalid_code };
  }
  if (!coupon.active) {
    return { ok: false, reason: "inactive", message: COUPON_MESSAGES.inactive };
  }
  const now = (context.now ?? new Date()).getTime();
  const startsAt = toTime(coupon.startsAt);
  const endsAt = toTime(coupon.endsAt);
  if (startsAt != null && now < startsAt) {
    return { ok: false, reason: "not_started", message: COUPON_MESSAGES.not_started };
  }
  if (endsAt != null && now > endsAt) {
    return { ok: false, reason: "expired", message: COUPON_MESSAGES.expired };
  }
  if (coupon.maxUses != null && coupon.timesUsed >= coupon.maxUses) {
    return { ok: false, reason: "exhausted", message: COUPON_MESSAGES.exhausted };
  }
  if (coupon.affiliateId != null && coupon.affiliateId !== (context.affiliateId ?? null)) {
    return { ok: false, reason: "wrong_store", message: COUPON_MESSAGES.wrong_store };
  }

  const subtotalCents = Number.isFinite(context.subtotalCents)
    ? Math.max(0, Math.round(context.subtotalCents))
    : 0;
  const minimum = Math.max(0, Math.round(coupon.minSubtotalCents ?? 0));
  if (subtotalCents < minimum) {
    return {
      ok: false,
      reason: "minimum_not_met",
      message: `Spend at least $${(minimum / 100).toFixed(2)} to use that coupon.`,
    };
  }

  const amountOffCents = couponDiscountForSubtotal(coupon, subtotalCents);
  if (amountOffCents <= 0) {
    return { ok: false, reason: "no_discount", message: COUPON_MESSAGES.no_discount };
  }

  return {
    ok: true,
    coupon,
    amountOffCents,
    discountType: coupon.discountType,
    discountBps: Math.max(0, Math.round(coupon.discountBps ?? 0)),
    discountCents: Math.max(0, Math.round(coupon.discountCents ?? 0)),
    minSubtotalCents: minimum,
    label: coupon.label?.trim() || `Coupon ${coupon.code}`,
  };
}

export type CouponLifecycleStatus = "active" | "scheduled" | "expired" | "inactive" | "exhausted";

/** Admin list badge only. The purchase rules stay in evaluateCoupon(). */
export function couponLifecycleStatus(
  coupon: Pick<CouponRule, "active" | "maxUses" | "timesUsed" | "startsAt" | "endsAt">,
  now = new Date(),
): CouponLifecycleStatus {
  if (!coupon.active) return "inactive";
  if (coupon.maxUses != null && coupon.timesUsed >= coupon.maxUses) return "exhausted";
  const at = now.getTime();
  const startsAt = toTime(coupon.startsAt);
  const endsAt = toTime(coupon.endsAt);
  if (startsAt != null && at < startsAt) return "scheduled";
  if (endsAt != null && at > endsAt) return "expired";
  return "active";
}

/** Display text for a coupon's value, e.g. "10% off" or "$25.00 off". */
export function couponValueLabel(
  coupon: Pick<CouponRule, "discountType" | "discountBps" | "discountCents">,
): string {
  if (coupon.discountType === "percent") {
    const percent = Math.max(0, coupon.discountBps) / 100;
    return `${percent.toLocaleString("en-US", { maximumFractionDigits: 2 })}% off`;
  }
  return `${(Math.max(0, coupon.discountCents) / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  })} off`;
}
