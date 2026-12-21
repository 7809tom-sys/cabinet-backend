/**
 * 90-day Auto Design credit (cabinet-frontend issue #460).
 *
 * A $9.99 five-design pack (Nov 29 plans) counts toward the first kitchen order
 * on the buyer's verified phone, once, when a kitchen design was saved on that
 * phone within 90 days of paying. Unlimited subscriptions earn no credit.
 *
 * OFF unless AUTO_DESIGN_ORDER_CREDIT=on, because it changes what a customer
 * pays. Run docs/sql/0320_auto_design_order_credit.tidb.sql first.
 */
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import {
  autoDesignOrderCredits,
  designerAccess,
  designerAccessPurchases,
  kitchenDesigns,
  orderRequests,
} from "../../drizzle/schema";
import type { getDb } from "../db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export const AUTO_DESIGN_CREDIT_WINDOW_DAYS = 90;
const CREDIT_PLAN_ID = "design_pack_5";
const WINDOW_MS = AUTO_DESIGN_CREDIT_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export interface AutoDesignCredit {
  phoneHash: string;
  purchaseId: number;
  creditCents: number;
  /** A cancelled order's claim that this one replaces. */
  replacesCreditId: number | null;
}

export function autoDesignCreditEnabled(): boolean {
  return process.env.AUTO_DESIGN_ORDER_CREDIT?.trim().toLowerCase() === "on";
}

/** The earliest pack payment followed by a kitchen design within the window. */
export function pickCreditPurchase<P extends { amountCents: number; createdAt: Date }>(
  purchases: readonly P[],
  designDates: readonly Date[],
): P | null {
  return [...purchases]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .find((p) => p.amountCents > 0 && designDates.some((d) => {
      const after = d.getTime() - p.createdAt.getTime();
      return after >= 0 && after <= WINDOW_MS;
    })) ?? null;
}

/**
 * The credit due on the order about to be placed, or null. A lookup failure
 * (for example the table is not created yet) never blocks the order.
 */
export async function findAutoDesignCredit(db: Db, userId: number, merchandiseCents: number): Promise<AutoDesignCredit | null> {
  if (!autoDesignCreditEnabled() || merchandiseCents <= 0) return null;
  try {
    const [mine] = await db
      .select({ phoneHash: designerAccess.phoneHash, verifiedAt: designerAccess.phoneVerifiedAt })
      .from(designerAccess)
      .where(eq(designerAccess.userId, userId))
      .limit(1);
    if (!mine?.phoneHash || !mine.verifiedAt) return null;

    const accounts = await db
      .select({ userId: designerAccess.userId })
      .from(designerAccess)
      .where(eq(designerAccess.phoneHash, mine.phoneHash));
    const userIds = accounts.map((row) => row.userId);

    const [claimed] = await db
      .select({ id: autoDesignOrderCredits.id, status: orderRequests.status })
      .from(autoDesignOrderCredits)
      .leftJoin(orderRequests, eq(orderRequests.id, autoDesignOrderCredits.orderId))
      .where(eq(autoDesignOrderCredits.phoneHash, mine.phoneHash))
      .limit(1);
    if (claimed && claimed.status !== "cancelled") return null;

    // "First kitchen order": no earlier live order with a cabinet line.
    const earlier = await db
      .select({ lineItems: orderRequests.lineItems })
      .from(orderRequests)
      .where(and(
        inArray(orderRequests.userId, userIds),
        ne(orderRequests.status, "draft"),
        ne(orderRequests.status, "cancelled"),
        ne(orderRequests.orderKind, "sample"),
      ));
    if (earlier.some((order) => (order.lineItems ?? []).some((line) => !line.productKind))) return null;

    const purchases = await db
      .select({ id: designerAccessPurchases.id, amountCents: designerAccessPurchases.amountCents, createdAt: designerAccessPurchases.createdAt })
      .from(designerAccessPurchases)
      .where(and(inArray(designerAccessPurchases.userId, userIds), eq(designerAccessPurchases.planId, CREDIT_PLAN_ID)));
    if (purchases.length === 0) return null;

    const designs = await db
      .select({ createdAt: kitchenDesigns.createdAt })
      .from(kitchenDesigns)
      .where(and(
        inArray(kitchenDesigns.userId, userIds),
        or(eq(kitchenDesigns.roomType, "kitchen"), isNull(kitchenDesigns.roomType)),
      ));
    const purchase = pickCreditPurchase(purchases, designs.map((d) => d.createdAt));
    if (!purchase) return null;

    return {
      phoneHash: mine.phoneHash,
      purchaseId: purchase.id,
      creditCents: Math.min(purchase.amountCents, merchandiseCents),
      replacesCreditId: claimed?.id ?? null,
    };
  } catch (error) {
    console.warn("[Auto Design credit] Lookup failed; the order is placed without a credit.", error);
    return null;
  }
}

/** Record the credit inside the order's transaction. Unique phoneHash stops a second use. */
export async function claimAutoDesignCredit(
  tx: Pick<Db, "insert" | "delete">,
  credit: AutoDesignCredit,
  userId: number,
  orderId: number,
): Promise<void> {
  if (credit.replacesCreditId) {
    await tx.delete(autoDesignOrderCredits).where(eq(autoDesignOrderCredits.id, credit.replacesCreditId));
  }
  try {
    await tx.insert(autoDesignOrderCredits).values({
      phoneHash: credit.phoneHash,
      userId,
      purchaseId: credit.purchaseId,
      orderId,
      creditCents: credit.creditCents,
    });
  } catch {
    throw new TRPCError({ code: "CONFLICT", message: "Your Auto Design credit was just used on another order. Please submit again." });
  }
}
