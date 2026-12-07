import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { adminProcedure, publicProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { affiliates, coupons, type Coupon } from "../../drizzle/schema";
import {
  couponLifecycleStatus,
  couponValueLabel,
  evaluateCoupon,
  normalizeCouponCode,
  type CouponRule,
} from "@shared/coupons";

const discountType = z.enum(["percent", "fixed_amount"]);

const codeInput = z.string().trim().min(2, "Coupon code must be at least 2 characters.").max(64);

const createInput = z.object({
  code: codeInput,
  label: z.string().trim().max(128).optional(),
  discountType,
  /** Percent off, 0.01 through 100. Ignored for fixed_amount. */
  percentOff: z.number().min(0.01).max(100).optional(),
  /** Fixed amount off in cents. Ignored for percent. */
  amountOffCents: z.number().int().min(1).max(100_000_000).optional(),
  minSubtotalCents: z.number().int().min(0).max(100_000_000).default(0),
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  active: z.boolean().default(true),
  affiliateId: z.number().int().positive().nullable().optional(),
});

const updateInput = z.object({
  id: z.number().int().positive(),
  code: codeInput.optional(),
  label: z.string().trim().max(128).nullable().optional(),
  discountType: discountType.optional(),
  percentOff: z.number().min(0.01).max(100).nullable().optional(),
  amountOffCents: z.number().int().min(1).max(100_000_000).nullable().optional(),
  minSubtotalCents: z.number().int().min(0).max(100_000_000).optional(),
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  active: z.boolean().optional(),
  affiliateId: z.number().int().positive().nullable().optional(),
});

function toRule(row: Coupon): CouponRule {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    discountType: row.discountType,
    discountBps: row.discountBps,
    discountCents: row.discountCents,
    minSubtotalCents: row.minSubtotalCents,
    maxUses: row.maxUses,
    timesUsed: row.timesUsed,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    active: row.active,
    affiliateId: row.affiliateId,
  };
}

function publicCoupon(row: Coupon) {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    discountType: row.discountType,
    discountBps: row.discountBps,
    discountCents: row.discountCents,
    minSubtotalCents: row.minSubtotalCents,
    maxUses: row.maxUses,
    timesUsed: row.timesUsed,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    active: row.active,
    affiliateId: row.affiliateId,
    status: couponLifecycleStatus(row),
    valueLabel: couponValueLabel(row),
  };
}

function assertValidityWindow(startsAt: Date | null | undefined, endsAt: Date | null | undefined) {
  if (startsAt && endsAt && endsAt.getTime() < startsAt.getTime()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "The end date must be after the start date." });
  }
}

function assertDiscountValue(
  type: "percent" | "fixed_amount",
  percentOff: number | null | undefined,
  amountOffCents: number | null | undefined,
) {
  if (type === "percent") {
    if (percentOff == null || percentOff < 0.01 || percentOff > 100) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a percent off between 0.01 and 100." });
    }
    return { discountBps: Math.round(percentOff * 100), discountCents: 0 };
  }
  if (amountOffCents == null || amountOffCents < 1) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a fixed discount of at least one cent." });
  }
  return { discountBps: 0, discountCents: amountOffCents };
}

async function assertAffiliateExists(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  affiliateId: number | null | undefined,
) {
  if (affiliateId == null) return;
  const [store] = await db
    .select({ id: affiliates.id })
    .from(affiliates)
    .where(eq(affiliates.id, affiliateId))
    .limit(1);
  if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "That storefront does not exist." });
}

async function assertCodeAvailable(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  code: string,
  exceptId?: number,
) {
  const [existing] = await db
    .select({ id: coupons.id })
    .from(coupons)
    .where(eq(coupons.code, code))
    .limit(1);
  if (existing && existing.id !== exceptId) {
    throw new TRPCError({ code: "CONFLICT", message: `Coupon code "${code}" is already in use.` });
  }
}

/** Resolve the storefront slug an anonymous checkout is looking at. */
async function affiliateIdForStoreScope(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  storeScope: string | null | undefined,
): Promise<number | null> {
  const slug = (storeScope ?? "").trim().toLowerCase();
  if (!slug || slug === "owner") return null;
  const [store] = await db
    .select({ id: affiliates.id, status: affiliates.status, storefrontEnabled: affiliates.storefrontEnabled })
    .from(affiliates)
    .where(eq(affiliates.slug, slug))
    .limit(1);
  if (!store || store.status !== "active" || !store.storefrontEnabled) return null;
  return store.id;
}

export const couponsRouter = router({
  // ─── Public: validate a code for the cart preview ──────────────────────────
  // Never writes. The order submission runs the same rules again against the
  // server-priced subtotal, so a browser cannot choose its own discount.
  validate: publicProcedure
    .input(z.object({
      code: z.string().trim().min(1).max(64),
      subtotalCents: z.number().int().min(0).max(100_000_000),
      storeScope: z.string().trim().max(255).optional(),
    }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const code = normalizeCouponCode(input.code);
      if (!code) {
        return { valid: false as const, code, reason: "invalid_code" as const, message: "That coupon code isn't valid." };
      }
      const [row] = await db.select().from(coupons).where(eq(coupons.code, code)).limit(1);
      const affiliateId = await affiliateIdForStoreScope(db, input.storeScope);
      const result = evaluateCoupon(row ? toRule(row) : null, {
        subtotalCents: input.subtotalCents,
        affiliateId,
      });
      if (!result.ok) {
        return { valid: false as const, code, reason: result.reason, message: result.message };
      }
      return {
        valid: true as const,
        code: result.coupon.code,
        label: result.label,
        discountType: result.discountType,
        discountBps: result.discountBps,
        discountCents: result.discountCents,
        minSubtotalCents: result.minSubtotalCents,
        amountOffCents: result.amountOffCents,
      };
    }),

  // ─── Admin: list every coupon ──────────────────────────────────────────────
  adminList: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) return [];
    const rows = await db.select().from(coupons).orderBy(desc(coupons.createdAt));
    return rows.map(publicCoupon);
  }),

  adminCreate: adminProcedure
    .input(createInput)
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const code = normalizeCouponCode(input.code);
      if (code.length < 2) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a coupon code with letters or numbers." });
      }
      const value = assertDiscountValue(input.discountType, input.percentOff, input.amountOffCents);
      assertValidityWindow(input.startsAt, input.endsAt);
      await assertCodeAvailable(db, code);
      await assertAffiliateExists(db, input.affiliateId);

      const result = await db.insert(coupons).values({
        code,
        label: input.label?.trim() || null,
        discountType: input.discountType,
        discountBps: value.discountBps,
        discountCents: value.discountCents,
        minSubtotalCents: input.minSubtotalCents ?? 0,
        maxUses: input.maxUses ?? null,
        startsAt: input.startsAt ?? null,
        endsAt: input.endsAt ?? null,
        active: input.active ?? true,
        affiliateId: input.affiliateId ?? null,
        createdBy: ctx.user.id,
      });
      const id = Number((result as unknown as [{ insertId: number }])[0]?.insertId ?? 0);
      const [created] = await db.select().from(coupons).where(eq(coupons.id, id)).limit(1);
      if (!created) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Coupon was created but could not be read back." });
      return publicCoupon(created);
    }),

  adminUpdate: adminProcedure
    .input(updateInput)
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const [existing] = await db.select().from(coupons).where(eq(coupons.id, input.id)).limit(1);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Coupon not found." });

      const nextType = input.discountType ?? existing.discountType;
      const nextPercent = input.percentOff !== undefined
        ? input.percentOff
        : nextType === existing.discountType && existing.discountType === "percent"
          ? existing.discountBps / 100
          : null;
      const nextFixed = input.amountOffCents !== undefined
        ? input.amountOffCents
        : nextType === existing.discountType && existing.discountType === "fixed_amount"
          ? existing.discountCents
          : null;
      // Only validate the value when this edit changes it, so an unrelated
      // rename or toggle never fails on legacy numbers.
      const changesValue = input.discountType !== undefined
        || input.percentOff !== undefined
        || input.amountOffCents !== undefined;
      const value = changesValue
        ? assertDiscountValue(nextType, nextPercent, nextFixed)
        : { discountBps: existing.discountBps, discountCents: existing.discountCents };

      const startsAt = input.startsAt !== undefined ? input.startsAt : existing.startsAt;
      const endsAt = input.endsAt !== undefined ? input.endsAt : existing.endsAt;
      assertValidityWindow(startsAt, endsAt);

      const code = input.code !== undefined ? normalizeCouponCode(input.code) : existing.code;
      if (code.length < 2) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a coupon code with letters or numbers." });
      }
      if (code !== existing.code) await assertCodeAvailable(db, code, input.id);
      if (input.affiliateId !== undefined) await assertAffiliateExists(db, input.affiliateId);

      await db.update(coupons).set({
        code,
        ...(input.label !== undefined ? { label: input.label?.trim() || null } : {}),
        discountType: nextType,
        discountBps: value.discountBps,
        discountCents: value.discountCents,
        ...(input.minSubtotalCents !== undefined ? { minSubtotalCents: input.minSubtotalCents } : {}),
        ...(input.maxUses !== undefined ? { maxUses: input.maxUses } : {}),
        startsAt,
        endsAt,
        ...(input.active !== undefined ? { active: input.active } : {}),
        ...(input.affiliateId !== undefined ? { affiliateId: input.affiliateId } : {}),
      }).where(eq(coupons.id, input.id));

      const [updated] = await db.select().from(coupons).where(eq(coupons.id, input.id)).limit(1);
      if (!updated) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Coupon was updated but could not be read back." });
      return publicCoupon(updated);
    }),

  adminDelete: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const result = await db.delete(coupons).where(eq(coupons.id, input.id));
      const header = (Array.isArray(result) ? result[0] : result) as
        | { affectedRows?: number; rowsAffected?: number }
        | undefined;
      const affected = Number(header?.affectedRows ?? header?.rowsAffected ?? 0);
      if (affected === 0) throw new TRPCError({ code: "NOT_FOUND", message: "Coupon not found." });
      return { ok: true as const, id: input.id };
    }),
});
