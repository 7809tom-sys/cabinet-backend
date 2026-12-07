/**
 * History of payment-link emails for one order.
 *
 * Rows live in order_payment_link_sends (docs/sql/0310). Until Tom runs that
 * file, reads return an empty list and writes report recorded: false. The
 * email itself is not blocked.
 */

import { desc, eq } from "drizzle-orm";
import { orderPaymentLinkSends } from "../../drizzle/schema";
import type { getDb } from "../db";
import { isMissingSchemaError } from "./orderSchemaGuard";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type PaymentLinkSendView = {
  id: number;
  sentAt: string;
  emailedTo: string | null;
  amountCents: number;
  offerText: string | null;
  stripeCouponId: string | null;
  stripeCouponName: string | null;
  designPdfAttached: boolean;
  invoiceAttached: boolean;
};

function iso(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  return new Date(0).toISOString();
}

export async function listPaymentLinkSends(db: Db, orderId: number): Promise<PaymentLinkSendView[]> {
  try {
    const rows = await db
      .select()
      .from(orderPaymentLinkSends)
      .where(eq(orderPaymentLinkSends.orderRequestId, orderId))
      .orderBy(desc(orderPaymentLinkSends.sentAt), desc(orderPaymentLinkSends.id));
    return rows.map((row) => ({
      id: row.id,
      sentAt: iso(row.sentAt),
      emailedTo: row.emailedTo ?? null,
      amountCents: row.amountCents,
      offerText: row.offerText ?? null,
      stripeCouponId: row.stripeCouponId ?? null,
      stripeCouponName: row.stripeCouponName ?? null,
      designPdfAttached: Boolean(row.designPdfAttached),
      invoiceAttached: row.invoiceAttached !== false,
    }));
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    console.warn("[Orders] Payment link history could not be read:", error instanceof Error ? error.message : String(error));
    return [];
  }
}

export async function recordPaymentLinkSend(db: Db, input: {
  orderId: number;
  sentAt: Date;
  sentByUserId: number | null;
  sentByName: string | null;
  emailedTo: string | null;
  amountCents: number;
  paymentUrl: string;
  offerText: string | null;
  stripeCouponId: string | null;
  stripeCouponName: string | null;
  designPdfAttached: boolean;
}): Promise<{ recorded: boolean }> {
  try {
    await db.insert(orderPaymentLinkSends).values({
      orderRequestId: input.orderId,
      sentAt: input.sentAt,
      sentByUserId: input.sentByUserId,
      sentByName: input.sentByName,
      emailedTo: input.emailedTo,
      amountCents: input.amountCents,
      paymentUrl: input.paymentUrl,
      offerText: input.offerText,
      stripeCouponId: input.stripeCouponId,
      stripeCouponName: input.stripeCouponName,
      designPdfAttached: input.designPdfAttached,
      invoiceAttached: true,
    });
    return { recorded: true };
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      console.warn("[Orders] Payment link send was not recorded:", error instanceof Error ? error.message : String(error));
    } else {
      console.warn("[Orders] Payment link send was not recorded. Run docs/sql/0310_order_payment_link_sends.tidb.sql.");
    }
    return { recorded: false };
  }
}
