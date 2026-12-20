// Abandoned-cart reminders.
//
//   syncCart / savedCart         a signed-in shopper's own cart, per store
//   status / saveSettings        house admin: the master switch, test mode, daily cap
//   storeSetting / setStoreSetting  an affiliate owner (or a house admin naming the
//                                store) turns reminders on or off for that store
//
// Sending happens only in the scheduled job (server/lib/cartReminders).

import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import {
  CART_REMINDER_DAILY_CAP_MAX,
  CART_REMINDER_DELAY_HOURS,
  CART_REMINDER_MAX_LINES,
  CART_REMINDER_MAX_PAYLOAD_BYTES,
} from "@shared/cartReminders";
import { isMissingSchemaError } from "../lib/orderSchemaGuard";
import { loadAffiliateSender } from "../lib/affiliateSender";
import { resolveSenderTargetAffiliateId } from "../lib/affiliateSenderSettings";
import { cartReminderBlockers } from "../lib/cartReminders/engine";
import { CART_REMINDER_LOG, readCartReminderEnv } from "../lib/cartReminders/runtime";
import {
  findActiveStoreIdBySlug,
  loadCartReminderSettings,
  loadCartReminderStatus,
  loadShopperCart,
  loadStoreRemindersOn,
  saveCartReminderSettings,
  saveShopperCart,
  saveStoreRemindersOn,
} from "../lib/cartReminders/store";
import { affiliates } from "../../drizzle/schema";
import { eq } from "drizzle-orm";

const MISSING_TABLES_MESSAGE = "Cart reminders need a database update first (docs/sql/0309_cart_reminders.tidb.sql).";

const storeSlugInput = z.string().trim().max(64).nullable();

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB unavailable" });
  return db;
}

/** Resolves the cart's store: null = Old Guys Cabinetry, a number = that active store, undefined = unknown slug. */
async function storeForSlug(db: Awaited<ReturnType<typeof requireDb>>, slug: string | null): Promise<number | null | undefined> {
  if (!slug) return null;
  const id = await findActiveStoreIdBySlug(db, slug);
  return id ?? undefined;
}

export const cartRemindersRouter = router({
  // The site calls this a few seconds after a signed-in shopper's cart changes.
  // It never fails the shopper's page: any problem answers { saved: false }.
  syncCart: protectedProcedure
    .input(z.object({
      storeSlug: storeSlugInput,
      items: z.array(z.record(z.string(), z.unknown())).max(CART_REMINDER_MAX_LINES),
    }))
    .mutation(async ({ ctx, input }) => {
      const email = (ctx.user.email ?? "").trim();
      if (!email || !email.includes("@")) return { saved: false as const };
      if (JSON.stringify(input.items).length > CART_REMINDER_MAX_PAYLOAD_BYTES) return { saved: false as const };
      const db = await getDb();
      if (!db) return { saved: false as const };
      try {
        const affiliateId = await storeForSlug(db, input.storeSlug);
        if (affiliateId === undefined) return { saved: false as const };
        const result = await saveShopperCart(db, { userId: ctx.user.id, email, affiliateId, items: input.items });
        return { saved: true as const, result };
      } catch (error) {
        if (!isMissingSchemaError(error)) {
          console.warn(`${CART_REMINDER_LOG} cart sync failed`, error instanceof Error ? error.name : "unknown");
        }
        return { saved: false as const };
      }
    }),

  // Brings a signed-in shopper's saved cart back on a device whose cart is empty,
  // so the link in a reminder opens the cart they left.
  savedCart: protectedProcedure
    .input(z.object({ storeSlug: storeSlugInput }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { items: null };
      try {
        const affiliateId = await storeForSlug(db, input.storeSlug);
        if (affiliateId === undefined) return { items: null };
        return { items: await loadShopperCart(db, ctx.user.id, affiliateId) };
      } catch (error) {
        if (!isMissingSchemaError(error)) {
          console.warn(`${CART_REMINDER_LOG} saved cart read failed`, error instanceof Error ? error.name : "unknown");
        }
        return { items: null };
      }
    }),

  status: adminProcedure.query(async () => {
    const db = await requireDb();
    const env = readCartReminderEnv();
    try {
      const settings = await loadCartReminderSettings(db);
      const counts = await loadCartReminderStatus(db);
      return {
        tablesReady: true as const,
        settings,
        blockers: cartReminderBlockers(env, settings),
        delayHours: CART_REMINDER_DELAY_HOURS,
        env: {
          testRecipient: env.ownerEmail,
          mailingAddress: env.mailingAddress,
          businessName: env.businessName,
        },
        ...counts,
      };
    } catch (error) {
      if (isMissingSchemaError(error)) {
        return { tablesReady: false as const, message: MISSING_TABLES_MESSAGE };
      }
      throw error;
    }
  }),

  saveSettings: adminProcedure
    .input(z.object({
      enabled: z.boolean(),
      testMode: z.boolean(),
      dailyCap: z.number().int().min(0).max(CART_REMINDER_DAILY_CAP_MAX),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      try {
        await saveCartReminderSettings(db, input, ctx.user.id);
        return loadCartReminderSettings(db);
      } catch (error) {
        if (isMissingSchemaError(error)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: MISSING_TABLES_MESSAGE });
        throw error;
      }
    }),

  // Store owner or house admin. Team members are refused, as for the store's email settings.
  storeSetting: protectedProcedure
    .input(z.object({ affiliateId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const affiliateId = await resolveSenderTargetAffiliateId(ctx, input.affiliateId);
      const mailboxReady = (await loadAffiliateSender(db, affiliateId)) != null;
      const [store] = await db
        .select({ publicAddress: affiliates.publicAddress })
        .from(affiliates)
        .where(eq(affiliates.id, affiliateId))
        .limit(1);
      try {
        const settings = await loadCartReminderSettings(db);
        return {
          tablesReady: true as const,
          affiliateId,
          enabled: await loadStoreRemindersOn(db, affiliateId),
          mailboxReady,
          addressSet: Boolean((store?.publicAddress ?? "").trim()),
          platformLive: settings.enabled && !settings.testMode,
          delayHours: CART_REMINDER_DELAY_HOURS,
        };
      } catch (error) {
        if (isMissingSchemaError(error)) return { tablesReady: false as const, affiliateId };
        throw error;
      }
    }),

  setStoreSetting: protectedProcedure
    .input(z.object({ affiliateId: z.number().int().positive(), enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const affiliateId = await resolveSenderTargetAffiliateId(ctx, input.affiliateId);
      try {
        await saveStoreRemindersOn(db, affiliateId, input.enabled, ctx.user.id);
        return { affiliateId, enabled: await loadStoreRemindersOn(db, affiliateId) };
      } catch (error) {
        if (isMissingSchemaError(error)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: MISSING_TABLES_MESSAGE });
        throw error;
      }
    }),
});
