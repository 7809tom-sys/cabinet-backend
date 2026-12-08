/**
 * Stripe coupons the admin can apply to a payment link.
 *
 * Nothing here invents a discount. A coupon is shown only when Stripe returns
 * it, and the checkout total stays the order total until Stripe applies the
 * coupon the admin picked. No coupon list means the offer is free text only.
 */

export type PaymentLinkCoupon = {
  id: string;
  name: string;
  percentOff: number | null;
  amountOffCents: number | null;
  currency: string | null;
};

type StripeCouponLike = {
  id?: string;
  name?: string | null;
  percent_off?: number | null;
  amount_off?: number | null;
  currency?: string | null;
  valid?: boolean;
  deleted?: boolean;
};

type CouponClient = {
  coupons: {
    list: (params: { limit: number }) => Promise<{ data?: StripeCouponLike[] }>;
    retrieve: (id: string) => Promise<StripeCouponLike>;
  };
};

export function paymentLinkCouponFromStripe(coupon: StripeCouponLike | null | undefined): PaymentLinkCoupon | null {
  if (!coupon || coupon.deleted || coupon.valid === false) return null;
  const id = typeof coupon.id === "string" ? coupon.id.trim() : "";
  if (!id) return null;
  const percent = typeof coupon.percent_off === "number" && Number.isFinite(coupon.percent_off) ? coupon.percent_off : null;
  const amount = typeof coupon.amount_off === "number" && Number.isFinite(coupon.amount_off) ? coupon.amount_off : null;
  return {
    id,
    name: (coupon.name ?? "").trim() || id,
    percentOff: percent,
    amountOffCents: amount,
    currency: coupon.currency ? coupon.currency.toLowerCase() : null,
  };
}

/** Label for the picker and the email. Uses only the numbers Stripe stored. */
export function couponChoiceLabel(coupon: PaymentLinkCoupon): string {
  const name = coupon.name || coupon.id;
  if (coupon.percentOff != null) return `${name} (${coupon.percentOff}% off)`;
  if (coupon.amountOffCents != null) {
    const money = (coupon.amountOffCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
    return `${name} (${money} off)`;
  }
  return name;
}

export async function listPaymentLinkCoupons(load: () => CouponClient): Promise<PaymentLinkCoupon[]> {
  try {
    const page = await load().coupons.list({ limit: 100 });
    const coupons = (page.data ?? [])
      .map((row) => paymentLinkCouponFromStripe(row))
      .filter((row): row is PaymentLinkCoupon => row != null);
    coupons.sort((a, b) => a.name.localeCompare(b.name));
    return coupons;
  } catch (error) {
    console.warn("[Orders] Stripe coupons could not be listed:", error instanceof Error ? error.message : String(error));
    return [];
  }
}

export async function retrievePaymentLinkCoupon(load: () => CouponClient, couponId: string): Promise<PaymentLinkCoupon | null> {
  const id = couponId.trim();
  if (!id) return null;
  try {
    return paymentLinkCouponFromStripe(await load().coupons.retrieve(id));
  } catch (error) {
    console.warn("[Orders] Stripe coupon could not be read:", error instanceof Error ? error.message : String(error));
    return null;
  }
}
