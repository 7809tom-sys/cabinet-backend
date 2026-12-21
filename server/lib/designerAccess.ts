/**
 * Designer access: the phone-verification gate, the design allowance, and the
 * three consumer plans Tom set on Nov 29, 2026.
 *
 *   free                    3 designs after a verified phone number
 *   design_pack_5           $9.99 one-time    +5 designs
 *   designer_unlimited_*    $169/month or $1,499/year    unlimited while paid
 *
 * ADDITIVE. This module never reads or writes designer_subscriptions ($1,199 /
 * $1,599 yearly) or the affiliate membership ($169/month or $1,195/year). Its
 * Checkout metadata carries purpose=designer_access, so the order path, the
 * membership webhook, and the yearly designer path all leave it alone.
 *
 * Every write is keyed on a Stripe id, so a retried webhook is a no-op. Until
 * docs/sql/0297_designer_access.tidb.sql is run the tables are missing: reads
 * answer "no access yet" and webhook writes are logged and skipped instead of
 * failing the whole webhook.
 */

import type Stripe from "stripe";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { getStripe } from "../stripe";
import { getDb } from "../db";
import { designerAccess, designerAccessPurchases, type DesignerAccess } from "../../drizzle/schema";
import {
  DESIGNER_ACCESS_PLANS,
  FREE_DESIGN_ALLOWANCE,
  designerAccessPlan,
  designsRemainingAfter,
  isUnlimitedUntil,
  type DesignerAccessPlan,
  type DesignerAccessPlanId,
} from "@shared/designerAccessPlans";
import { addMonthsUtc } from "@shared/affiliateMembershipPlans";
import { hashPhoneE164, normalizePhoneE164 } from "./twilioVerify";

export const DESIGNER_ACCESS_PURPOSE = "designer_access";
export { FREE_DESIGN_ALLOWANCE };

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type DesignerAccessErrorCode = "phone_unverified" | "no_designs_left" | "unknown_plan";

/** A refusal the router turns into a typed TRPCError, not a 500. */
export class DesignerAccessError extends Error {
  constructor(readonly code: DesignerAccessErrorCode, message: string) {
    super(message);
    this.name = "DesignerAccessError";
  }
}

// ─── Pure state ──────────────────────────────────────────────────────────────

export interface DesignerAccessView {
  phoneVerified: boolean;
  /** Last four digits only; the full number is never stored or returned. */
  phoneLast4: string | null;
  unlimited: boolean;
  unlimitedUntil: string | null;
  planId: DesignerAccessPlanId | null;
  freeDesignsUsed: number;
  designCredits: number;
  /** Designs left, or null when a paid unlimited plan is active. */
  designsRemaining: number | null;
}

/** Project a stored row into the shape the API and the client use. */
export function designerAccessView(
  row: DesignerAccess | null,
  now: Date,
  /** Free designs used on this verified phone across every account. Defaults to this row's own. */
  phoneFreeUsed?: number,
): DesignerAccessView {
  if (!row) {
    return {
      phoneVerified: false,
      phoneLast4: null,
      unlimited: false,
      unlimitedUntil: null,
      planId: null,
      freeDesignsUsed: 0,
      designCredits: 0,
      designsRemaining: FREE_DESIGN_ALLOWANCE,
    };
  }
  const unlimited = isUnlimitedUntil(row.unlimitedUntil, now);
  const planId = (row.planId ?? null) as DesignerAccessPlanId | null;
  return {
    phoneVerified: Boolean(row.phoneVerifiedAt),
    phoneLast4: row.phoneLast4 ?? null,
    unlimited,
    unlimitedUntil: row.unlimitedUntil ? row.unlimitedUntil.toISOString() : null,
    planId: planId && DESIGNER_ACCESS_PLANS[planId] ? planId : null,
    freeDesignsUsed: phoneFreeUsed ?? row.freeDesignsUsed,
    designCredits: row.designCredits,
    designsRemaining: unlimited ? null : designsRemainingAfter(phoneFreeUsed ?? row.freeDesignsUsed, row.designCredits),
  };
}

/** True when this user may open the designer at all. */
export function canUseDesigner(view: DesignerAccessView): boolean {
  return view.phoneVerified || view.unlimited || (view.designsRemaining ?? 0) > 0;
}

/** When a plan paid for at `from` runs out, or null for the one-time pack. */
export function paidThroughFor(plan: DesignerAccessPlan, from: Date): Date | null {
  if (plan.mode !== "subscription" || !plan.interval) return null;
  return new Date(addMonthsUtc(from.getTime(), plan.interval === "year" ? 12 : 1));
}

// ─── Checkout ────────────────────────────────────────────────────────────────

export function designerAccessMetadata(input: {
  userId: number;
  planId: DesignerAccessPlanId;
  customerEmail?: string | null;
}): Record<string, string> {
  return {
    purpose: DESIGNER_ACCESS_PURPOSE,
    user_id: String(input.userId),
    access_plan: input.planId,
    customer_email: input.customerEmail ?? "",
  };
}

export function isDesignerAccessMetadata(metadata: Record<string, string> | null | undefined): boolean {
  return metadata?.purpose === DESIGNER_ACCESS_PURPOSE;
}

export function designerAccessProductName(plan: DesignerAccessPlan): string {
  return `Old Guys Cabinetry — ${plan.name}`;
}

export function buildDesignerAccessCheckoutParams(input: {
  userId: number;
  planId: DesignerAccessPlanId;
  customerEmail?: string | null;
  successUrl: string;
  cancelUrl: string;
}): Stripe.Checkout.SessionCreateParams {
  const plan = DESIGNER_ACCESS_PLANS[input.planId];
  const metadata = designerAccessMetadata(input);
  const productName = designerAccessProductName(plan);
  const description =
    plan.mode === "payment"
      ? `${plan.designsIncluded} designs added to your account. One payment, never expires.`
      : plan.interval === "year"
        ? "Unlimited kitchen designs, billed yearly. Cancel any time; access runs to the end of the paid year."
        : "Unlimited kitchen designs, billed monthly. Cancel any time; access runs to the end of the paid month.";

  return {
    ui_mode: "hosted_page",
    mode: plan.mode,
    client_reference_id: String(input.userId),
    ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
    billing_address_collection: "auto",
    phone_number_collection: { enabled: false },
    automatic_tax: { enabled: false },
    allow_promotion_codes: false,
    line_items: [
      {
        price_data: {
          currency: "usd",
          unit_amount: plan.amountCents,
          ...(plan.mode === "subscription" && plan.interval
            ? { recurring: { interval: plan.interval, interval_count: 1 } }
            : {}),
          product_data: {
            name: productName,
            description,
            metadata: { access_plan: plan.id },
          },
        },
        quantity: 1,
      },
    ],
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    metadata,
    ...(plan.mode === "subscription" ? { subscription_data: { metadata, description: productName } } : {}),
  };
}

export async function createDesignerAccessCheckout(input: {
  userId: number;
  planId: DesignerAccessPlanId;
  customerEmail?: string | null;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ url: string; sessionId: string; planId: DesignerAccessPlanId }> {
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.create(buildDesignerAccessCheckoutParams(input));
  if (!session.url) throw new Error("Stripe did not return a checkout URL");
  return { url: session.url, sessionId: session.id, planId: input.planId };
}

// ─── Storage ─────────────────────────────────────────────────────────────────

/**
 * True when the failure is about the designer_access SCHEMA rather than about
 * this customer: the tables are missing (0297) or a column added later is
 * missing (0298). Either way the gate cannot be evaluated, so callers fail OPEN
 * and let the customer save and order. Money must never be blocked by our own
 * migration lag.
 */
export function isDesignerAccessSchemaError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = error;
  let mentionsDesignerAccess = false;
  let mentionsSchemaProblem = false;

  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const e = cur as { message?: unknown; cause?: unknown; code?: unknown; errno?: unknown };
    const message = typeof e.message === "string" ? e.message : "";

    if (/designer_access/i.test(message)) mentionsDesignerAccess = true;
    if (
      /unknown column|doesn't exist|does not exist|unknown table|no such table|ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/i.test(message)
    ) {
      mentionsSchemaProblem = true;
    }
    if (
      e.code === "ER_NO_SUCH_TABLE" ||
      e.code === "ER_BAD_FIELD_ERROR" ||
      e.errno === 1146 ||
      e.errno === 1054
    ) {
      mentionsSchemaProblem = true;
    }

    // Drizzle puts the SQL in the outer error and MySQL's "unknown column"
    // detail on the cause, so both facts can live on different chain entries.
    if (mentionsDesignerAccess && mentionsSchemaProblem) return true;
    cur = e.cause;
  }
  return false;
}

/** Older name, kept so existing call sites keep compiling. */
export function isMissingDesignerAccessTable(error: unknown): boolean {
  return isDesignerAccessSchemaError(error);
}

async function safeWrite(label: string, write: () => Promise<unknown>): Promise<boolean> {
  try {
    await write();
    return true;
  } catch (error) {
    if (isMissingDesignerAccessTable(error)) {
      console.warn(`[Designer access] ${label} skipped: designer_access tables are not created yet (docs/sql/0297).`);
      return false;
    }
    throw error;
  }
}

let warnedAboutDesignerPhoneColumns = false;
let designerPhoneColumnsAvailable: boolean | null = null;

/**
 * Read only the 0297 columns. This keeps the designer gate working when the
 * later 0298 phone columns have not been applied yet: usage and verification
 * still work, and only the readable phone number / fixed allowance start are
 * unavailable until the migration lands.
 */
async function loadDesignerAccessWithoutPhoneColumns(db: Db, userId: number): Promise<DesignerAccess | null> {
  const [row] = await db
    .select({
      id: designerAccess.id,
      userId: designerAccess.userId,
      phoneHash: designerAccess.phoneHash,
      phoneLast4: designerAccess.phoneLast4,
      phoneVerifiedAt: designerAccess.phoneVerifiedAt,
      freeDesignsUsed: designerAccess.freeDesignsUsed,
      designCredits: designerAccess.designCredits,
      unlimitedUntil: designerAccess.unlimitedUntil,
      planId: designerAccess.planId,
      stripeCustomerId: designerAccess.stripeCustomerId,
      stripeSubscriptionId: designerAccess.stripeSubscriptionId,
      createdAt: designerAccess.createdAt,
      updatedAt: designerAccess.updatedAt,
    })
    .from(designerAccess)
    .where(eq(designerAccess.userId, userId))
    .limit(1);

  return row
    ? ({ ...row, phoneE164: null, freeAllowanceStartedAt: null } as DesignerAccess)
    : null;
}

/** The user's row, or null. Also null before the SQL has been run. */
export async function loadDesignerAccess(db: Db, userId: number): Promise<DesignerAccess | null> {
  if (designerPhoneColumnsAvailable === false) {
    return loadDesignerAccessWithoutPhoneColumns(db, userId);
  }

  try {
    const [row] = await db.select().from(designerAccess).where(eq(designerAccess.userId, userId)).limit(1);
    designerPhoneColumnsAvailable = true;
    return row ?? null;
  } catch (error) {
    if (!isMissingDesignerAccessTable(error)) throw error;

    // If the whole table is missing, the fallback below will fail too and we
    // preserve the established "no access yet" behaviour. If only 0298's
    // columns are missing, the narrower select gives the gate a usable row.
    try {
      const fallback = await loadDesignerAccessWithoutPhoneColumns(db, userId);
      designerPhoneColumnsAvailable = false;
      if (!warnedAboutDesignerPhoneColumns) {
        warnedAboutDesignerPhoneColumns = true;
        console.warn(
          "[Designer access] Reading without phoneE164/freeAllowanceStartedAt. Run docs/sql/0298_designer_verified_phone.tidb.sql to store the verified number for the CRM.",
        );
      }
      return fallback;
    } catch (fallbackError) {
      if (isMissingDesignerAccessTable(fallbackError)) return null;
      throw fallbackError;
    }
  }
}

/**
 * Free designs used on this row's verified phone, summed over every account
 * that proved the same number. One phone gets one free allowance, however many
 * email addresses it signs up with.
 */
export async function loadPhoneFreeUsed(db: Pick<Db, "select">, row: DesignerAccess): Promise<number> {
  if (!row.phoneHash) return row.freeDesignsUsed;
  const [total] = await db
    .select({ used: sql<string>`COALESCE(SUM(${designerAccess.freeDesignsUsed}), 0)` })
    .from(designerAccess)
    .where(eq(designerAccess.phoneHash, row.phoneHash));
  return Math.max(row.freeDesignsUsed, Number(total?.used ?? 0));
}

/** Insert the zero-state row if the user has none, then return it. */
export async function ensureDesignerAccess(db: Db, userId: number): Promise<DesignerAccess> {
  const existing = await loadDesignerAccess(db, userId);
  if (existing) return existing;
  await db.insert(designerAccess).values({ userId }).onDuplicateKeyUpdate({ set: { userId } });
  const created = await loadDesignerAccess(db, userId);
  if (!created) throw new Error("Designer access row could not be created.");
  return created;
}

/**
 * Mark the phone verified. Storing the hash and last four digits lets a repeat
 * verification be recognised without keeping the number itself.
 */
export async function markPhoneVerified(
  db: Db,
  userId: number,
  phoneE164: string,
  now = new Date(),
): Promise<DesignerAccess> {
  const normalized = normalizePhoneE164(phoneE164);
  const existing = await ensureDesignerAccess(db, userId);
  const base = {
    phoneHash: hashPhoneE164(normalized),
    phoneLast4: normalized.slice(-4),
    phoneVerifiedAt: now,
  };
  const full = {
    ...base,
    // Kept so staff can read which number was proven; the API never returns it.
    phoneE164: normalized,
    // The three free designs start at the FIRST verification and never move.
    ...(existing.freeAllowanceStartedAt ? {} : { freeAllowanceStartedAt: now }),
  };
  try {
    await db.update(designerAccess).set(full).where(eq(designerAccess.userId, userId));
  } catch (error) {
    // 0298 adds phoneE164 and freeAllowanceStartedAt. If it has not been run the
    // verification must still succeed, just without the readable number.
    if (!isDesignerAccessSchemaError(error)) throw error;
    console.warn(
      "[Designer access] Verifying without phoneE164/freeAllowanceStartedAt: run docs/sql/0298 to store the number for the CRM.",
    );
    await db.update(designerAccess).set(base).where(eq(designerAccess.userId, userId));
  }
  const updated = await loadDesignerAccess(db, userId);
  if (!updated) throw new Error("Designer access row disappeared after verification.");
  return updated;
}

/**
 * The proven number and when it was proven, for the CRM. Null until verified.
 * Missing tables answer null like every other read here.
 */
export async function loadVerifiedPhone(
  db: Db,
  userId: number,
): Promise<{ phone: string; verifiedAt: Date } | null> {
  const row = await loadDesignerAccess(db, userId);
  if (!row?.phoneE164 || !row.phoneVerifiedAt) return null;
  return { phone: row.phoneE164, verifiedAt: row.phoneVerifiedAt };
}

export interface DesignConsumption {
  unlimited: boolean;
  designsRemaining: number | null;
  usedFreeDesign: boolean;
}

/**
 * Spend one design. Free allowance first, then paid credits. Unlimited plans
 * skip both counters.
 *
 * The free-allowance decrement is a conditional UPDATE, so two concurrent
 * requests cannot both take the last free design; the loser falls through to
 * the credit path and fails with no_designs_left when that is empty too.
 */
export async function consumeDesignerDesign(db: Db, userId: number, now = new Date()): Promise<DesignConsumption> {
  try {
    return await consumeDesignerDesignOrThrow(db, userId, now);
  } catch (error) {
    // Until docs/sql/0297 is run the tables do not exist. Saving a design must
    // keep working in that window, so consumption is skipped rather than turning
    // every save into a 500. The gate starts enforcing the moment the SQL lands.
    if (isMissingDesignerAccessTable(error)) {
      console.warn(
        "[Designer access] Design use not counted: designer_access tables are not created yet (docs/sql/0297).",
      );
      return { unlimited: false, designsRemaining: null, usedFreeDesign: false };
    }
    throw error;
  }
}

async function consumeDesignerDesignOrThrow(db: Db, userId: number, now: Date): Promise<DesignConsumption> {
  const row = await ensureDesignerAccess(db, userId);
  if (!row.phoneVerifiedAt) {
    throw new DesignerAccessError("phone_unverified", "Verify your mobile number before using the kitchen designer.");
  }
  if (isUnlimitedUntil(row.unlimitedUntil, now)) {
    return { unlimited: true, designsRemaining: null, usedFreeDesign: false };
  }

  // Lock every account on this phone before counting, so two accounts cannot
  // both take the last free design.
  const freeAffected = await db.transaction(async (tx) => {
    const samePhone = row.phoneHash ? eq(designerAccess.phoneHash, row.phoneHash) : eq(designerAccess.userId, userId);
    const rows = await tx.select({ used: designerAccess.freeDesignsUsed }).from(designerAccess).where(samePhone).for("update");
    if (rows.reduce((sum, r) => sum + r.used, 0) >= FREE_DESIGN_ALLOWANCE) return 0;
    const taken = await tx
      .update(designerAccess)
      .set({ freeDesignsUsed: sql`${designerAccess.freeDesignsUsed} + 1` })
      .where(and(eq(designerAccess.userId, userId), lt(designerAccess.freeDesignsUsed, FREE_DESIGN_ALLOWANCE)));
    return (taken as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0;
  });

  if (freeAffected > 0) {
    const after = await loadDesignerAccess(db, userId);
    return {
      unlimited: false,
      designsRemaining: after
        ? designsRemainingAfter(await loadPhoneFreeUsed(db, after), after.designCredits)
        : null,
      usedFreeDesign: true,
    };
  }

  const creditTaken = await db
    .update(designerAccess)
    .set({ designCredits: sql`${designerAccess.designCredits} - 1` })
    .where(and(eq(designerAccess.userId, userId), sql`${designerAccess.designCredits} > 0`));
  const creditAffected = (creditTaken as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0;

  if (creditAffected > 0) {
    const after = await loadDesignerAccess(db, userId);
    return {
      unlimited: false,
      designsRemaining: after
        ? designsRemainingAfter(await loadPhoneFreeUsed(db, after), after.designCredits)
        : 0,
      usedFreeDesign: false,
    };
  }

  throw new DesignerAccessError(
    "no_designs_left",
    "You have used your three free designs. Buy five more for $9.99 or go unlimited.",
  );
}

/**
 * Give a consumed design back when the work it paid for failed. Mirrors
 * consumeDesignerDesign: the free allowance comes back first, otherwise a paid
 * credit does. Unlimited plans spent nothing, so nothing is returned.
 */
export async function refundDesignerDesign(
  db: Db,
  userId: number,
  consumption: DesignConsumption | null,
): Promise<void> {
  if (!consumption || consumption.unlimited) return;
  if (consumption.usedFreeDesign) {
    await db
      .update(designerAccess)
      .set({ freeDesignsUsed: sql`GREATEST(${designerAccess.freeDesignsUsed} - 1, 0)` })
      .where(eq(designerAccess.userId, userId));
    return;
  }
  await db
    .update(designerAccess)
    .set({ designCredits: sql`${designerAccess.designCredits} + 1` })
    .where(eq(designerAccess.userId, userId));
}

// ─── Webhook ─────────────────────────────────────────────────────────────────
export type DesignerAccessWebhookOutcome =
  | { handled: false; reason: string }
  | { handled: true; action: string; userId?: number | null };

function metadataOf(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === "string") out[key] = raw;
  }
  return out;
}

function idOf(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object") {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "string" && id.trim()) return id;
  }
  return null;
}

function positiveInt(value: string | undefined): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function invoiceSubscription(invoice: Stripe.Invoice): { id: string | null; metadata: Record<string, string> } {
  const parent = invoice.parent;
  const details = parent?.type === "subscription_details" ? parent.subscription_details : null;
  const id = idOf((invoice as unknown as { subscription?: unknown }).subscription) ?? idOf(details?.subscription);
  return { id, metadata: metadataOf(details?.metadata) };
}

function invoicePeriodEnd(invoice: Stripe.Invoice): Date | null {
  const ends = (invoice.lines?.data ?? [])
    .map((line) => line.period?.end)
    .filter((end): end is number => typeof end === "number" && end > 0);
  return ends.length > 0 ? new Date(Math.max(...ends) * 1000) : null;
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session): Promise<DesignerAccessWebhookOutcome> {
  const metadata = metadataOf(session.metadata);
  if (!isDesignerAccessMetadata(metadata)) return { handled: false, reason: "not_designer_access" };
  const plan = designerAccessPlan(metadata.access_plan);
  const userId = positiveInt(metadata.user_id);
  if (!plan || !userId) {
    console.error(`[Designer access] Checkout ${session.id} is missing a plan id or user id.`);
    return { handled: true, action: "ignored_incomplete_session", userId };
  }
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await ensureDesignerAccess(db, userId);
  const createdMs = typeof session.created === "number" ? session.created * 1000 : Date.now();

  if (plan.mode === "payment") {
    const designs = plan.designsIncluded ?? 0;
    const written = await safeWrite("credit pack", async () => {
      // Unique session id: a retried webhook hits the duplicate key and does not
      // grant the credits a second time.
      const inserted = await db
        .insert(designerAccessPurchases)
        .values({
          userId,
          planId: plan.id,
          designsAdded: designs,
          amountCents: session.amount_total ?? plan.amountCents,
          stripeCheckoutSessionId: session.id,
          stripePaymentIntentId: idOf(session.payment_intent),
        })
        .onDuplicateKeyUpdate({ set: { stripePaymentIntentId: idOf(session.payment_intent) } });
      const affected = (inserted as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0;
      // MySQL reports 1 for a fresh insert and 0 for a duplicate that changed
      // nothing; credit only on the fresh insert.
      if (affected === 1) {
        await db
          .update(designerAccess)
          .set({ designCredits: sql`${designerAccess.designCredits} + ${designs}`, planId: plan.id })
          .where(eq(designerAccess.userId, userId));
      }
    });
    return { handled: true, action: written ? `credited:${plan.id}` : "table_missing", userId };
  }

  const subscriptionId = idOf(session.subscription);
  const paidThrough = paidThroughFor(plan, new Date(createdMs)) ?? new Date(createdMs);
  const written = await safeWrite("activate unlimited", () =>
    db
      .update(designerAccess)
      .set({
        planId: plan.id,
        unlimitedUntil: paidThrough,
        stripeCustomerId: idOf(session.customer),
        stripeSubscriptionId: subscriptionId,
      })
      .where(eq(designerAccess.userId, userId)),
  );
  return { handled: true, action: written ? `unlimited:${plan.id}` : "table_missing", userId };
}

async function handleInvoice(invoice: Stripe.Invoice, paid: boolean): Promise<DesignerAccessWebhookOutcome> {
  const { id: subscriptionId, metadata: subscriptionMetadata } = invoiceSubscription(invoice);
  const metadata = metadataOf(invoice.metadata);
  const source = isDesignerAccessMetadata(subscriptionMetadata) ? subscriptionMetadata : metadata;
  if (!isDesignerAccessMetadata(source)) return { handled: false, reason: "not_designer_access_invoice" };
  if (!subscriptionId) return { handled: true, action: "ignored_no_subscription" };
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const periodEnd = invoicePeriodEnd(invoice);
  const written = await safeWrite(paid ? "renew unlimited" : "mark past due", () =>
    db
      .update(designerAccess)
      .set(paid ? { ...(periodEnd ? { unlimitedUntil: periodEnd } : {}) } : { unlimitedUntil: null })
      .where(eq(designerAccess.stripeSubscriptionId, subscriptionId)),
  );
  return { handled: true, action: written ? (paid ? "renewed" : "past_due") : "table_missing" };
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription): Promise<DesignerAccessWebhookOutcome> {
  if (!isDesignerAccessMetadata(metadataOf(subscription.metadata))) {
    return { handled: false, reason: "not_designer_access_subscription" };
  }
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const written = await safeWrite("end unlimited", () =>
    db.update(designerAccess).set({ unlimitedUntil: null }).where(eq(designerAccess.stripeSubscriptionId, subscription.id)),
  );
  return { handled: true, action: written ? "ended" : "table_missing" };
}

/** Called from server/stripeWebhook.ts before the order and membership paths. */
export async function handleDesignerAccessStripeEvent(event: Stripe.Event): Promise<DesignerAccessWebhookOutcome> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
    case "invoice.paid":
      return handleInvoice(event.data.object as Stripe.Invoice, true);
    case "invoice.payment_failed":
      return handleInvoice(event.data.object as Stripe.Invoice, false);
    case "customer.subscription.deleted":
      return handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
    default:
      return { handled: false, reason: "event_not_handled" };
  }
}

/** The signed-in user's newest purchase, or null. */
export async function loadLatestDesignerPurchase(db: Db, userId: number) {
  try {
    const [row] = await db
      .select()
      .from(designerAccessPurchases)
      .where(eq(designerAccessPurchases.userId, userId))
      .orderBy(desc(designerAccessPurchases.createdAt))
      .limit(1);
    return row ?? null;
  } catch (error) {
    if (isMissingDesignerAccessTable(error)) return null;
    throw error;
  }
}
