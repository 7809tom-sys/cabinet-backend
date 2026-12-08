/**
 * CRM side of a payment-link email.
 *
 * The customer is a CRM deal. An order that already has one is updated.
 * Otherwise the open deal with the same email in the same store (or the house
 * pipeline) is updated. A person with no deal gets one. The activity is the
 * timeline line "Payment link emailed".
 */

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { crmActivities, crmDeals } from "../../drizzle/schema";
import type { getDb } from "../db";
import { ensureAffiliatePipelineDeal } from "./crmPipelineAttach";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type PaymentLinkDealCandidate = {
  id: number;
  orderRequestId: number | null;
  contactEmail: string | null;
};

export function formatPaymentLinkUsd(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** The timeline sentence. The offer line is omitted when the admin left it blank. */
export function paymentLinkCrmActivityBody(input: {
  sentAtIso: string;
  amountCents: number;
  url: string;
  offerText?: string | null;
  couponLabel?: string | null;
}): string {
  const lines = [
    "Payment link emailed",
    `Date: ${input.sentAtIso}`,
    `Amount: ${formatPaymentLinkUsd(input.amountCents)}`,
    `Link: ${input.url}`,
  ];
  const offer = input.offerText?.trim();
  if (offer) lines.push(`Offer: ${offer}`);
  const coupon = input.couponLabel?.trim();
  if (coupon) lines.push(`Stripe coupon: ${coupon}`);
  return lines.join("\n");
}

/**
 * Which deal receives the activity.
 * "use" updates that deal. "create" means there is no matching customer yet.
 */
export function choosePaymentLinkDeal(input: {
  orderId: number;
  orderDeals: PaymentLinkDealCandidate[];
  emailDeals: PaymentLinkDealCandidate[];
}): { action: "use"; id: number } | { action: "create" } {
  const linked = input.orderDeals.find((deal) => deal.orderRequestId === input.orderId);
  if (linked) return { action: "use", id: linked.id };
  const open = input.emailDeals.find((deal) => deal.orderRequestId == null);
  if (open) return { action: "use", id: open.id };
  const any = input.emailDeals[0];
  if (any) return { action: "use", id: any.id };
  return { action: "create" };
}

export function paymentLinkDealPatch(existing: {
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  orderRequestId?: number | null;
  estimatedValue?: string | null;
}, incoming: {
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  orderRequestId: number;
  estimatedValue?: string | null;
}): Record<string, string | number> {
  const patch: Record<string, string | number> = {};
  if (!(existing.contactName ?? "").trim() && incoming.contactName?.trim()) patch.contactName = incoming.contactName.trim();
  if (!(existing.contactEmail ?? "").trim() && incoming.contactEmail?.trim()) patch.contactEmail = incoming.contactEmail.trim().toLowerCase();
  if (!(existing.contactPhone ?? "").trim() && incoming.contactPhone?.trim()) patch.contactPhone = incoming.contactPhone.trim();
  if (existing.orderRequestId == null) patch.orderRequestId = incoming.orderRequestId;
  if ((existing.estimatedValue == null || existing.estimatedValue === "") && incoming.estimatedValue?.trim()) {
    patch.estimatedValue = incoming.estimatedValue.trim();
  }
  return patch;
}

function scopeCondition(affiliateId: number | null) {
  return affiliateId == null ? isNull(crmDeals.affiliateId) : eq(crmDeals.affiliateId, affiliateId);
}

export async function logPaymentLinkEmailed(db: Db, input: {
  affiliateId: number | null;
  ownerUserId: number | null;
  orderId: number;
  requestNumber: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  estimatedValue: string | null;
  sentAtIso: string;
  amountCents: number;
  url: string;
  offerText: string | null;
  couponLabel: string | null;
}): Promise<{ crmLogged: boolean; dealId: number | null }> {
  try {
    const email = input.contactEmail?.trim().toLowerCase() || null;
    const orderDeals = await db
      .select({
        id: crmDeals.id,
        orderRequestId: crmDeals.orderRequestId,
        contactEmail: crmDeals.contactEmail,
      })
      .from(crmDeals)
      .where(and(eq(crmDeals.orderRequestId, input.orderId), scopeCondition(input.affiliateId)))
      .limit(5);
    const emailDeals = email
      ? await db
        .select({
          id: crmDeals.id,
          orderRequestId: crmDeals.orderRequestId,
          contactEmail: crmDeals.contactEmail,
        })
        .from(crmDeals)
        .where(and(scopeCondition(input.affiliateId), sql`lower(${crmDeals.contactEmail}) = ${email}`))
        .orderBy(desc(crmDeals.updatedAt))
        .limit(20)
      : [];
    const choice = choosePaymentLinkDeal({ orderId: input.orderId, orderDeals, emailDeals });
    let dealId = choice.action === "use" ? choice.id : 0;
    if (choice.action === "create") {
      const created = await ensureAffiliatePipelineDeal(db, {
        affiliateId: input.affiliateId,
        ownerUserId: input.ownerUserId,
        title: `Order ${input.requestNumber}${input.contactName ? ` — ${input.contactName}` : ""}`,
        stage: "new",
        contactName: input.contactName,
        contactEmail: email,
        contactPhone: input.contactPhone,
        estimatedValue: input.estimatedValue,
        source: "order_request",
        orderRequestId: input.orderId,
        match: "order",
      });
      dealId = created.id;
    } else {
      const [existing] = await db.select().from(crmDeals).where(eq(crmDeals.id, dealId)).limit(1);
      if (existing) {
        const patch = paymentLinkDealPatch(existing, {
          contactName: input.contactName,
          contactEmail: email,
          contactPhone: input.contactPhone,
          orderRequestId: input.orderId,
          estimatedValue: input.estimatedValue,
        });
        if (Object.keys(patch).length > 0) {
          await db.update(crmDeals).set(patch).where(eq(crmDeals.id, dealId));
        }
      }
    }
    await db.insert(crmActivities).values({
      dealId,
      authorUserId: input.ownerUserId,
      kind: "email",
      body: paymentLinkCrmActivityBody({
        sentAtIso: input.sentAtIso,
        amountCents: input.amountCents,
        url: input.url,
        offerText: input.offerText,
        couponLabel: input.couponLabel,
      }),
    });
    return { crmLogged: true, dealId };
  } catch (error) {
    console.warn("[Orders] Payment link was emailed but the CRM activity was not saved:", error instanceof Error ? error.message : String(error));
    return { crmLogged: false, dealId: null };
  }
}
