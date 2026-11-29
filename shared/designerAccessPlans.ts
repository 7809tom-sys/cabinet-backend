// Designer access plans — the consumer price list requested on Nov 29, 2026.
//
//   design_pack_5                $9.99      one-time    adds 5 designs
//   designer_unlimited_monthly   $169/month   recurring   unlimited designs
//   designer_unlimited_yearly    $1,499/year  recurring   unlimited designs
//
// ADDITIVE ONLY. These do not read, change, or replace the yearly designer
// tiers in shared/designerSubscriptionTiers.ts ($1,199 Designer + Website and
// $1,599 Designer only), nor the affiliate membership in shared/affiliate.ts
// ($169/month or $1,195/year). Those keep their own Stripe wiring; this file is
// the single source of truth for the three prices above so the pricing page and
// the Stripe Checkout line item can never disagree.
//
// No database, no Stripe client, no clock — pure data and formatting.

import { formatTierAmount } from "./designerSubscriptionTiers";

/** Designs every verified phone gets before paying anything. */
export const FREE_DESIGN_ALLOWANCE = 3;

export const DESIGNER_ACCESS_PLAN_IDS = [
  "design_pack_5",
  "designer_unlimited_monthly",
  "designer_unlimited_yearly",
] as const;

export type DesignerAccessPlanId = (typeof DESIGNER_ACCESS_PLAN_IDS)[number];
export type DesignerAccessPlanMode = "payment" | "subscription";
export type DesignerAccessPlanInterval = "month" | "year";

export interface DesignerAccessPlan {
  id: DesignerAccessPlanId;
  name: string;
  amountCents: number;
  /** Stripe Checkout mode: "payment" charges once, "subscription" renews. */
  mode: DesignerAccessPlanMode;
  /** Renewal interval; null for the one-time pack. */
  interval: DesignerAccessPlanInterval | null;
  /** Designs this plan adds. null means unlimited while the plan is active. */
  designsIncluded: number | null;
  /** Short line under the price. */
  tagline: string;
  /** What the plan includes, in display order. */
  includes: readonly string[];
}

export const DESIGNER_ACCESS_PLANS: Record<DesignerAccessPlanId, DesignerAccessPlan> = {
  design_pack_5: {
    id: "design_pack_5",
    name: "5 designs",
    amountCents: 999,
    mode: "payment",
    interval: null,
    designsIncluded: 5,
    tagline: "Buy five more designs. One payment, no subscription.",
    includes: ["5 designs", "Never expires", "One-time payment"],
  },
  designer_unlimited_monthly: {
    id: "designer_unlimited_monthly",
    name: "Unlimited — monthly",
    amountCents: 16_900,
    mode: "subscription",
    interval: "month",
    designsIncluded: null,
    tagline: "Design without counting. Billed monthly, cancel any time.",
    includes: ["Unlimited designs", "Cancel any time"],
  },
  designer_unlimited_yearly: {
    id: "designer_unlimited_yearly",
    name: "Unlimited — yearly",
    amountCents: 149_900,
    mode: "subscription",
    interval: "year",
    designsIncluded: null,
    tagline: "The full year up front, at a lower effective rate than monthly.",
    includes: ["Unlimited designs", "One payment per year"],
  },
};

export function isDesignerAccessPlanId(value: unknown): value is DesignerAccessPlanId {
  return typeof value === "string" && (DESIGNER_ACCESS_PLAN_IDS as readonly string[]).includes(value);
}

export function designerAccessPlan(value: unknown): DesignerAccessPlan | null {
  return isDesignerAccessPlanId(value) ? DESIGNER_ACCESS_PLANS[value] : null;
}

/** Plans in display order: the unlimited plans first, the one-time pack last. */
export function designerAccessPlanChoices(): DesignerAccessPlan[] {
  return ["designer_unlimited_monthly", "designer_unlimited_yearly", "design_pack_5"].map(
    (id) => DESIGNER_ACCESS_PLANS[id as DesignerAccessPlanId],
  );
}

/** "$9.99", "$169", "$1,499" — whole amounts drop the cents. */
export function formatPlanAmount(amountCents: number): string {
  return formatTierAmount(amountCents);
}

/** "$9.99 one-time", "$169/month", "$1,499/year". */
export function formatPlanPrice(plan: DesignerAccessPlan): string {
  const amount = formatPlanAmount(plan.amountCents);
  return plan.mode === "payment" ? `${amount} one-time` : `${amount}/${plan.interval}`;
}

/** Designs left after spending `used` of the free allowance plus any credits. */
export function designsRemainingAfter(freeDesignsUsed: number, designCredits: number): number {
  const used = Number.isFinite(freeDesignsUsed) ? Math.max(0, Math.floor(freeDesignsUsed)) : 0;
  const credits = Number.isFinite(designCredits) ? Math.max(0, Math.floor(designCredits)) : 0;
  return Math.max(0, FREE_DESIGN_ALLOWANCE - used) + credits;
}

/** True while a paid unlimited plan has not reached its paid-through date. */
export function isUnlimitedUntil(unlimitedUntil: Date | null | undefined, now: Date): boolean {
  return Boolean(unlimitedUntil && unlimitedUntil.getTime() > now.getTime());
}

/**
 * Staff roles that are never counted against the three-design consumer
 * allowance. Internal accounts (admin, designer, sales_rep) stay unlimited so
 * testing and support work never blocks on a counter. Affiliates are not listed
 * here: they keep their own five-use ledger and admin top-ups.
 */
export const DESIGNER_ACCESS_UNLIMITED_ROLES = ["admin", "designer", "sales_rep"] as const;

export function roleIsUnlimitedForTesting(role: string | null | undefined): boolean {
  return typeof role === "string" && (DESIGNER_ACCESS_UNLIMITED_ROLES as readonly string[]).includes(role);
}
