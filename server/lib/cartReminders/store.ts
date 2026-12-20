// Database side of abandoned-cart reminders (TiDB / MySQL via drizzle).
// Tables come from docs/sql/0309_cart_reminders.tidb.sql.

import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import {
  affiliates,
  cartReminderCarts,
  cartReminderSends,
  cartReminderSettings,
  cartReminderStoreSettings,
  cartReminderSuppressions,
  orderRequests,
  outreachSuppressions,
  users,
} from "../../../drizzle/schema";
import {
  cartReminderItemCount,
  cartReminderLines,
  cartReminderScopeKey,
  normalizeCartReminderSettings,
  type CartReminderSettings,
} from "@shared/cartReminders";
import type { getDb } from "../../db";
import { loadAffiliateSender } from "../affiliateSender";
import { isMissingSchemaError } from "../orderSchemaGuard";
import type { CartReminderStore, DueCart } from "./engine";

export type CartReminderDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export const CART_REMINDER_SETTINGS_ID = 1;

function affected(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  return Number((header as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function newUnsubscribeToken(): string {
  return randomBytes(24).toString("base64url");
}

export function cartItemsHash(items: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(items)).digest("hex");
}

export async function loadCartReminderSettings(db: CartReminderDb): Promise<CartReminderSettings> {
  const [row] = await db
    .select()
    .from(cartReminderSettings)
    .where(eq(cartReminderSettings.id, CART_REMINDER_SETTINGS_ID))
    .limit(1);
  return normalizeCartReminderSettings(row ?? null);
}

export async function saveCartReminderSettings(db: CartReminderDb, settings: CartReminderSettings, userId: number | null): Promise<void> {
  const values = {
    enabled: settings.enabled,
    testMode: settings.testMode,
    dailyCap: settings.dailyCap,
    updatedByUserId: userId,
  };
  await db
    .insert(cartReminderSettings)
    .values({ id: CART_REMINDER_SETTINGS_ID, ...values })
    .onDuplicateKeyUpdate({ set: values });
}

export async function loadStoreRemindersOn(db: CartReminderDb, affiliateId: number): Promise<boolean> {
  const [row] = await db
    .select({ enabled: cartReminderStoreSettings.enabled })
    .from(cartReminderStoreSettings)
    .where(eq(cartReminderStoreSettings.affiliateId, affiliateId))
    .limit(1);
  return row?.enabled === true;
}

export async function saveStoreRemindersOn(db: CartReminderDb, affiliateId: number, enabled: boolean, userId: number | null): Promise<void> {
  await db
    .insert(cartReminderStoreSettings)
    .values({ affiliateId, enabled, updatedByUserId: userId })
    .onDuplicateKeyUpdate({ set: { enabled, updatedByUserId: userId } });
}

/** The active store with this storefront slug, or null. */
export async function findActiveStoreIdBySlug(db: CartReminderDb, slug: string): Promise<number | null> {
  const clean = slug.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(clean)) return null;
  const [row] = await db
    .select({ id: affiliates.id, status: affiliates.status })
    .from(affiliates)
    .where(eq(affiliates.slug, clean))
    .limit(1);
  return row && row.status === "active" ? row.id : null;
}

/**
 * Saves the shopper's latest cart for one store. An unchanged cart changes
 * nothing, so reloading a page never restarts the two-day clock. An emptied
 * cart (removed by hand, or checked out) is marked cleared and never reminded.
 */
export async function saveShopperCart(
  db: CartReminderDb,
  input: { userId: number; email: string; affiliateId: number | null; items: unknown[] },
): Promise<"saved" | "unchanged" | "cleared" | "ignored"> {
  const scopeKey = cartReminderScopeKey(input.affiliateId);
  const email = normalizeEmail(input.email);
  const hash = cartItemsHash(input.items);
  const itemCount = cartReminderItemCount(cartReminderLines(input.items));
  const [existing] = await db
    .select()
    .from(cartReminderCarts)
    .where(and(eq(cartReminderCarts.userId, input.userId), eq(cartReminderCarts.scopeKey, scopeKey)))
    .limit(1);

  if (!existing) {
    if (itemCount === 0) return "ignored";
    await db.insert(cartReminderCarts).values({
      userId: input.userId,
      scopeKey,
      affiliateId: input.affiliateId,
      email,
      items: input.items,
      itemsHash: hash,
      itemCount,
      lastActivityAt: new Date(),
      status: "open",
      unsubscribeToken: newUnsubscribeToken(),
    });
    return "saved";
  }
  if (existing.itemsHash === hash && existing.email === email) return "unchanged";
  if (itemCount === 0) {
    await db
      .update(cartReminderCarts)
      .set({ items: [], itemsHash: hash, itemCount: 0, email, status: "cleared", statusReason: "cart was emptied" })
      .where(eq(cartReminderCarts.id, existing.id));
    return "cleared";
  }
  await db
    .update(cartReminderCarts)
    .set({ items: input.items, itemsHash: hash, itemCount, email, lastActivityAt: new Date(), status: "open", statusReason: null })
    .where(eq(cartReminderCarts.id, existing.id));
  return "saved";
}

/** The shopper's saved cart for one store, for bringing it back on another device. */
export async function loadShopperCart(db: CartReminderDb, userId: number, affiliateId: number | null): Promise<unknown[] | null> {
  const [row] = await db
    .select({ items: cartReminderCarts.items, status: cartReminderCarts.status, itemCount: cartReminderCarts.itemCount })
    .from(cartReminderCarts)
    .where(and(eq(cartReminderCarts.userId, userId), eq(cartReminderCarts.scopeKey, cartReminderScopeKey(affiliateId))))
    .limit(1);
  if (!row || row.status === "cleared" || row.itemCount === 0 || !Array.isArray(row.items)) return null;
  return row.items as unknown[];
}

/**
 * True when the shopper has submitted an order since `since`. Site orders are
 * saved to order_requests by orders.createRequest; a draft is not an order.
 */
export async function hasSubmittedOrderSince(db: CartReminderDb, userId: number, since: Date): Promise<boolean> {
  const [row] = await db
    .select({ id: orderRequests.id })
    .from(orderRequests)
    .where(and(
      eq(orderRequests.userId, userId),
      gte(orderRequests.createdAt, since),
      ne(orderRequests.status, "draft"),
    ))
    .limit(1);
  return Boolean(row);
}

/**
 * Called when a signed-in shopper submits an order: their saved cart for that
 * store is cleared at once, so it is never reminded or restored on another
 * device. The saved items and their hash are kept on purpose: the site does not
 * empty the browser cart after an order, so the next sync sends the same cart,
 * which then counts as unchanged instead of reopening it and starting the
 * two-day clock again. Only a cart that really changes afterwards reopens.
 */
export async function markShopperCartOrdered(db: CartReminderDb, userId: number, affiliateId: number | null): Promise<void> {
  await db
    .update(cartReminderCarts)
    .set({ status: "cleared", statusReason: "ordered" })
    .where(and(eq(cartReminderCarts.userId, userId), eq(cartReminderCarts.scopeKey, cartReminderScopeKey(affiliateId))));
}

/**
 * Order hook for orders.createRequest. Fire-and-forget: it never throws and the
 * order never waits for it. Missing tables (0309 not run yet) are ignored quietly.
 */
export function recordCartReminderOrder(db: CartReminderDb, userId: number, affiliateId: number | null): Promise<void> {
  return (async () => {
    try {
      await markShopperCartOrdered(db, userId, affiliateId);
    } catch (error) {
      if (isMissingSchemaError(error)) return;
      console.warn("[CartReminders] could not clear the saved cart after an order", error instanceof Error ? error.name : "unknown");
    }
  })();
}

export function createCartReminderStore(db: CartReminderDb): CartReminderStore {
  return {
    getSettings: () => loadCartReminderSettings(db),

    async countSentSince(since) {
      const [row] = await db
        .select({ n: sql<number>`count(*)` })
        .from(cartReminderSends)
        .where(and(gte(cartReminderSends.createdAt, since), eq(cartReminderSends.status, "sent")));
      return Number(row?.n ?? 0);
    },

    async listDueCarts(dueBefore, notBefore, limit, includeHouse) {
      const conditions = [
        eq(cartReminderCarts.status, "open"),
        lte(cartReminderCarts.lastActivityAt, dueBefore),
        gte(cartReminderCarts.lastActivityAt, notBefore),
      ];
      if (!includeHouse) conditions.push(isNotNull(cartReminderCarts.affiliateId));
      const rows = await db
        .select({
          id: cartReminderCarts.id,
          userId: cartReminderCarts.userId,
          affiliateId: cartReminderCarts.affiliateId,
          email: cartReminderCarts.email,
          items: cartReminderCarts.items,
          lastActivityAt: cartReminderCarts.lastActivityAt,
          remindedAt: cartReminderCarts.remindedAt,
          unsubscribeToken: cartReminderCarts.unsubscribeToken,
          shopperName: users.name,
        })
        .from(cartReminderCarts)
        .leftJoin(users, eq(users.id, cartReminderCarts.userId))
        .where(and(...conditions))
        .orderBy(asc(cartReminderCarts.lastActivityAt))
        .limit(limit);
      return rows.map((row): DueCart => ({ ...row, shopperName: row.shopperName ?? null }));
    },

    async claimCart(id, lastActivityAt, now) {
      const result = await db
        .update(cartReminderCarts)
        .set({ status: "reminded", remindedAt: now, statusReason: null })
        .where(and(
          eq(cartReminderCarts.id, id),
          eq(cartReminderCarts.status, "open"),
          eq(cartReminderCarts.lastActivityAt, lastActivityAt),
        ));
      return affected(result) === 1;
    },

    async markCart(id, status, reason) {
      await db
        .update(cartReminderCarts)
        .set({ status, statusReason: reason.slice(0, 160) })
        .where(eq(cartReminderCarts.id, id));
    },

    async isSuppressed(email) {
      const clean = normalizeEmail(email);
      const [own] = await db
        .select({ id: cartReminderSuppressions.id })
        .from(cartReminderSuppressions)
        .where(eq(cartReminderSuppressions.email, clean))
        .limit(1);
      if (own) return true;
      // Someone who unsubscribed from Old Guys Cabinetry follow-up email does not get these either.
      const [outreach] = await db
        .select({ id: outreachSuppressions.id })
        .from(outreachSuppressions)
        .where(eq(outreachSuppressions.email, clean))
        .limit(1);
      return Boolean(outreach);
    },

    async suppress(email, reason, source) {
      await db
        .insert(cartReminderSuppressions)
        .values({ email: normalizeEmail(email), reason, source })
        .onDuplicateKeyUpdate({ set: { source } });
    },

    hasOrderSince: (userId, since) => hasSubmittedOrderSince(db, userId, since),

    async loadStore(affiliateId) {
      const [row] = await db
        .select({
          id: affiliates.id,
          storeName: affiliates.storeName,
          slug: affiliates.slug,
          status: affiliates.status,
          publicAddress: affiliates.publicAddress,
          publicEmail: affiliates.publicEmail,
        })
        .from(affiliates)
        .where(eq(affiliates.id, affiliateId))
        .limit(1);
      if (!row) return null;
      return {
        affiliateId: row.id,
        storeName: row.storeName,
        slug: row.slug,
        active: row.status === "active",
        publicAddress: row.publicAddress ?? "",
        publicEmail: row.publicEmail ?? "",
        remindersOn: await loadStoreRemindersOn(db, row.id),
        sender: await loadAffiliateSender(db, row.id),
      };
    },

    async logSend(row) {
      await db.insert(cartReminderSends).values({
        cartId: row.cartId,
        userId: row.userId,
        affiliateId: row.affiliateId,
        shopperEmail: row.shopperEmail,
        toEmail: row.toEmail,
        testMode: row.testMode,
        status: row.status,
        error: row.error ?? null,
        transport: row.transport ?? null,
        fromAddress: row.fromAddress ?? null,
        providerMessageId: row.providerMessageId ?? null,
      });
    },

    async findCartEmailByToken(token) {
      const [row] = await db
        .select({ email: cartReminderCarts.email })
        .from(cartReminderCarts)
        .where(eq(cartReminderCarts.unsubscribeToken, token))
        .limit(1);
      return row?.email ?? null;
    },
  };
}

/** Admin status card: counts and the most recent sends. */
export async function loadCartReminderStatus(db: CartReminderDb, now: Date = new Date()) {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [sent] = await db
    .select({ n: sql<number>`count(*)` })
    .from(cartReminderSends)
    .where(and(gte(cartReminderSends.createdAt, since), eq(cartReminderSends.status, "sent")));
  const byStatus = await db
    .select({ status: cartReminderCarts.status, n: sql<number>`count(*)` })
    .from(cartReminderCarts)
    .groupBy(cartReminderCarts.status);
  const [storesOn] = await db
    .select({ n: sql<number>`count(*)` })
    .from(cartReminderStoreSettings)
    .where(eq(cartReminderStoreSettings.enabled, true));
  const [suppressed] = await db.select({ n: sql<number>`count(*)` }).from(cartReminderSuppressions);
  const recent = await db
    .select()
    .from(cartReminderSends)
    .orderBy(desc(cartReminderSends.createdAt))
    .limit(25);
  const storeIds = Array.from(new Set(recent.map((row) => row.affiliateId).filter((id): id is number => id != null)));
  const names = storeIds.length
    ? await db.select({ id: affiliates.id, storeName: affiliates.storeName }).from(affiliates).where(inArray(affiliates.id, storeIds))
    : [];
  const nameById = new Map(names.map((row) => [row.id, row.storeName]));
  return {
    sentLast24h: Number(sent?.n ?? 0),
    carts: Object.fromEntries(byStatus.map((row) => [row.status, Number(row.n)])) as Record<string, number>,
    storesOn: Number(storesOn?.n ?? 0),
    suppressed: Number(suppressed?.n ?? 0),
    recent: recent.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      store: row.affiliateId == null ? null : nameById.get(row.affiliateId) ?? `Store #${row.affiliateId}`,
      shopperEmail: row.shopperEmail,
      toEmail: row.toEmail,
      testMode: row.testMode,
      status: row.status,
      error: row.error,
    })),
  };
}
