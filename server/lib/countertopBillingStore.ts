/**
 * Storage for countertop billing by delivery state (docs/sql/0312).
 *
 * countertop_billing_states holds the admin's ticks. order_countertop_billing
 * records, per order, whether the countertop was billed with the order or is
 * pending confirmation, and the amounts held back.
 *
 * Every failure falls to the safe side. Until the SQL is run, or if a read
 * fails, no state is ticked and every countertop is pending: an order is never
 * charged for a countertop by accident.
 */
import { and, eq, inArray } from "drizzle-orm";
import { countertopBillingStates, orderCountertopBilling } from "../../drizzle/schema";
import type { getDb } from "../db";
import { isMissingSchemaError } from "./orderSchemaGuard";
import {
  countertopAmountsForOrder,
  normalizeCountertopStateCode,
  orderAmountsDueNow,
  resolveCountertopStatus,
  type CountertopAmounts,
  type CountertopBillingStatus,
  type CountertopOrderSource,
  type OrderChargeAmounts,
} from "../../shared/countertopBilling";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

function warn(action: string, error: unknown): void {
  if (isMissingSchemaError(error)) return;
  console.warn(`[CountertopBilling] ${action}:`, error instanceof Error ? error.message : String(error));
}

/** State codes ticked to bill the countertop with the order. Empty on any failure. */
export async function readAutoBillStates(db: Db): Promise<{ states: string[]; schemaReady: boolean }> {
  try {
    const rows = await db
      .select({ stateCode: countertopBillingStates.stateCode })
      .from(countertopBillingStates)
      .where(eq(countertopBillingStates.autoBill, true));
    const states = rows
      .map((row) => normalizeCountertopStateCode(row.stateCode))
      .filter((code): code is string => code != null)
      .sort();
    return { states, schemaReady: true };
  } catch (error) {
    warn("Ticked states could not be read, so every state is treated as unticked", error);
    return { states: [], schemaReady: !isMissingSchemaError(error) };
  }
}

export async function stateBillsCountertopWithOrder(db: Db, state: string | null | undefined): Promise<boolean> {
  const code = normalizeCountertopStateCode(state);
  if (!code) return false;
  try {
    const [row] = await db
      .select({ autoBill: countertopBillingStates.autoBill })
      .from(countertopBillingStates)
      .where(and(eq(countertopBillingStates.stateCode, code), eq(countertopBillingStates.autoBill, true)))
      .limit(1);
    return Boolean(row?.autoBill);
  } catch (error) {
    warn(`The setting for ${code} could not be read, so it is treated as unticked`, error);
    return false;
  }
}

export class CountertopBillingSchemaMissing extends Error {
  constructor() {
    super("Run docs/sql/0312_countertop_billing_states.tidb.sql before changing this setting.");
  }
}

export async function setStateAutoBill(db: Db, input: { state: string; autoBill: boolean; userId: number | null }): Promise<void> {
  const code = normalizeCountertopStateCode(input.state);
  if (!code) throw new Error(`Not a US state: ${input.state}`);
  try {
    await db
      .insert(countertopBillingStates)
      .values({ stateCode: code, autoBill: input.autoBill, updatedByUserId: input.userId })
      .onDuplicateKeyUpdate({ set: { autoBill: input.autoBill, updatedByUserId: input.userId } });
  } catch (error) {
    if (isMissingSchemaError(error)) throw new CountertopBillingSchemaMissing();
    throw error;
  }
}

export type OrderCountertopRecord = {
  status: CountertopBillingStatus;
  stateCode: string | null;
  amounts: CountertopAmounts;
  paidAt: Date | null;
};

export async function readOrderCountertopRecords(db: Db, orderIds: number[]): Promise<Map<number, OrderCountertopRecord>> {
  const out = new Map<number, OrderCountertopRecord>();
  const ids = Array.from(new Set(orderIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (ids.length === 0) return out;
  try {
    const rows = await db.select().from(orderCountertopBilling).where(inArray(orderCountertopBilling.orderRequestId, ids));
    for (const row of rows) {
      out.set(row.orderRequestId, {
        status: row.status,
        stateCode: row.stateCode ?? null,
        amounts: {
          merchandiseCents: row.merchandiseCents,
          discountCents: row.discountCents,
          shippingCents: row.shippingCents,
          taxCents: row.taxCents,
          slabCount: row.slabCount,
        },
        paidAt: row.paidAt ?? null,
      });
    }
  } catch (error) {
    warn("Order countertop records could not be read, so their countertops are treated as pending", error);
  }
  return out;
}

/** Record the decision taken at submit. Never blocks the order. */
export async function recordOrderCountertopBilling(db: Db, input: {
  orderRequestId: number;
  status: Exclude<CountertopBillingStatus, "paid">;
  stateCode: string | null;
  amounts: CountertopAmounts;
}): Promise<boolean> {
  try {
    await db.insert(orderCountertopBilling).values({
      orderRequestId: input.orderRequestId,
      status: input.status,
      stateCode: input.stateCode,
      merchandiseCents: input.amounts.merchandiseCents,
      discountCents: input.amounts.discountCents,
      shippingCents: input.amounts.shippingCents,
      taxCents: input.amounts.taxCents,
      slabCount: input.amounts.slabCount,
    });
    return true;
  } catch (error) {
    warn(`Order ${input.orderRequestId} countertop decision was not recorded; it reads as pending`, error);
    return false;
  }
}

export async function rememberCountertopSession(db: Db, orderRequestId: number, stripeSessionId: string): Promise<void> {
  try {
    await db.update(orderCountertopBilling).set({ stripeSessionId }).where(eq(orderCountertopBilling.orderRequestId, orderRequestId));
  } catch (error) {
    warn(`Countertop checkout for order ${orderRequestId} was not remembered`, error);
  }
}

/** Called by the Stripe webhook when a countertop balance checkout is paid. */
export async function markCountertopPaid(db: Db, orderRequestId: number, stripeSessionId: string | null): Promise<boolean> {
  try {
    const [existing] = await db
      .select({ status: orderCountertopBilling.status })
      .from(orderCountertopBilling)
      .where(eq(orderCountertopBilling.orderRequestId, orderRequestId))
      .limit(1);
    if (!existing) {
      console.error(`[CountertopBilling] Paid countertop checkout ${stripeSessionId ?? "?"} has no record for order ${orderRequestId}.`);
      return false;
    }
    if (existing.status === "paid") return true;
    await db
      .update(orderCountertopBilling)
      .set({ status: "paid", paidAt: new Date(), ...(stripeSessionId ? { stripeSessionId } : {}) })
      .where(eq(orderCountertopBilling.orderRequestId, orderRequestId));
    return true;
  } catch (error) {
    console.error(`[CountertopBilling] Countertop payment for order ${orderRequestId} could not be stamped:`, error instanceof Error ? error.message : String(error));
    return false;
  }
}

export type CountertopChargeView = {
  status: CountertopBillingStatus | null;
  amounts: CountertopAmounts | null;
};

/**
 * The countertop status and amounts for one order. A stored record wins; an
 * order without one is computed from its lines and reads as pending.
 */
export function countertopChargeView(order: CountertopOrderSource, record: OrderCountertopRecord | null | undefined): CountertopChargeView {
  const computed = countertopAmountsForOrder(order);
  const amounts = record?.amounts ?? computed;
  return { status: resolveCountertopStatus(record?.status ?? null, amounts), amounts };
}

export async function readCountertopChargeView(db: Db, orderId: number, order: CountertopOrderSource): Promise<CountertopChargeView> {
  const records = await readOrderCountertopRecords(db, [orderId]);
  return countertopChargeView(order, records.get(orderId));
}

export { orderAmountsDueNow, type OrderChargeAmounts };
