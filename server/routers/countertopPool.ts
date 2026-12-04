/**
 * Countertop pool: a market-area pool of signed countertop jobs that fills one
 * slab truck.
 *
 * Privacy is the point: a store sees the aggregate counts for its market and
 * its own jobs in full, never another store's customer, contact, price or name.
 * Admin sees everything. The pool is an amenity of every affiliate account, not
 * an add-on.
 *
 * No deposit. A job counts only once the customer who bought the cabinets signs
 * off. Payment is requested when the truck has a load and a target week, and the
 * final slab order is placed only against paid slabs.
 */

import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import {
  affiliates,
  countertopPoolJobs,
  countertopPools,
  type CountertopPool,
  type CountertopPoolJob,
} from "../../drizzle/schema";
import { resolveAffiliateAccess } from "../lib/affiliateAccess";
import { TRPCError } from "@trpc/server";

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const PAYMENT_BUSINESS_DAYS = 5;

function addBusinessDays(from: Date, days: number): Date {
  const result = new Date(from.getTime());
  let added = 0;
  while (added < days) {
    result.setDate(result.getDate() + 1);
    const day = result.getDay();
    if (day !== 0 && day !== 6) added += 1;
  }
  return result;
}

function summarize(pool: CountertopPool, jobs: CountertopPoolJob[]) {
  const signed = jobs.filter((job) => job.status === "signed").length;
  const paid = jobs.filter((job) => job.status === "paid").length;
  const counted = signed + paid;
  const remaining = (target: number) => Math.max(0, target - counted);
  const remainingPaid = (target: number) => Math.max(0, target - paid);
  return {
    signed,
    paid,
    counted,
    remainingToHalf: remaining(pool.halfTruckSlabs),
    remainingToFull: remaining(pool.fullTruckSlabs),
    remainingToBuffer: remaining(pool.bufferSlabs),
    paidToHalf: remainingPaid(pool.halfTruckSlabs),
    paidToFull: remainingPaid(pool.fullTruckSlabs),
  };
}

async function requireDb(): Promise<Database> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
  return db;
}

async function requireAffiliateId(
  db: Database,
  user: { id: number; email: string | null; role?: string | null } | null,
): Promise<number> {
  if (!user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in required." });
  const access = await resolveAffiliateAccess(db, user as never);
  if (!access?.affiliateId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "No affiliate store is linked to this login." });
  }
  return access.affiliateId;
}

async function loadPool(db: Database, poolId: number): Promise<CountertopPool> {
  const [pool] = await db.select().from(countertopPools).where(eq(countertopPools.id, poolId)).limit(1);
  if (!pool) throw new TRPCError({ code: "NOT_FOUND", message: "Countertop pool not found." });
  return pool;
}

async function loadJobs(db: Database, poolId: number): Promise<CountertopPoolJob[]> {
  return db.select().from(countertopPoolJobs).where(eq(countertopPoolJobs.poolId, poolId));
}

export const countertopPoolRouter = router({
  /** Every active pool, with aggregate counts only. */
  listPools: protectedProcedure.query(async () => {
    const db = await requireDb();
    const pools = await db
      .select()
      .from(countertopPools)
      .where(eq(countertopPools.isActive, true));
    if (pools.length === 0) return [];
    const jobs = await db
      .select()
      .from(countertopPoolJobs)
      .where(inArray(countertopPoolJobs.poolId, pools.map((pool) => pool.id)));
    return pools.map((pool) => ({
      id: pool.id,
      slug: pool.slug,
      name: pool.name,
      state: pool.state,
      status: pool.status,
      targetWeek: pool.targetWeek,
      confirmedDate: pool.confirmedDate,
      halfTruckSlabs: pool.halfTruckSlabs,
      fullTruckSlabs: pool.fullTruckSlabs,
      bufferSlabs: pool.bufferSlabs,
      ...summarize(pool, jobs.filter((job) => job.poolId === pool.id)),
    }));
  }),

  /** One pool: aggregate for everyone, full detail for the caller's own jobs. */
  myPool: protectedProcedure
    .input(z.object({ poolId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const affiliateId = await requireAffiliateId(db, ctx.user);
      const pool = await loadPool(db, input.poolId);
      const jobs = await loadJobs(db, pool.id);
      const own = jobs.filter((job) => job.affiliateId === affiliateId);
      return {
        id: pool.id,
        slug: pool.slug,
        name: pool.name,
        state: pool.state,
        status: pool.status,
        targetWeek: pool.targetWeek,
        confirmedDate: pool.confirmedDate,
        halfTruckSlabs: pool.halfTruckSlabs,
        fullTruckSlabs: pool.fullTruckSlabs,
        bufferSlabs: pool.bufferSlabs,
        ...summarize(pool, jobs),
        yourSigned: own.filter((job) => job.status === "signed").length,
        yourPaid: own.filter((job) => job.status === "paid").length,
        yourJobs: own.map((job) => ({
          id: job.id,
          customerName: job.customerName,
          address: job.address,
          zip: job.zip,
          signedOffAt: job.signedOffAt,
          status: job.status,
          paidAt: job.paidAt,
          paymentDeadline: job.paymentDeadline,
        })),
      };
    }),

  /** Count a job only after the cabinet-buying customer signs off. No deposit. */
  addJob: protectedProcedure
    .input(
      z.object({
        poolId: z.number().int().positive(),
        customerName: z.string().trim().min(2).max(160),
        address: z.string().trim().max(255).optional(),
        zip: z.string().trim().regex(/^\d{5}$/).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const affiliateId = await requireAffiliateId(db, ctx.user);
      const pool = await loadPool(db, input.poolId);
      if (!pool.isActive) throw new TRPCError({ code: "BAD_REQUEST", message: "This pool is closed." });

      const duplicate = await db
        .select({ id: countertopPoolJobs.id })
        .from(countertopPoolJobs)
        .where(
          and(
            eq(countertopPoolJobs.poolId, pool.id),
            eq(countertopPoolJobs.affiliateId, affiliateId),
            eq(countertopPoolJobs.customerName, input.customerName),
            inArray(countertopPoolJobs.status, ["signed", "paid"]),
          ),
        )
        .limit(1);
      if (duplicate.length > 0) {
        throw new TRPCError({ code: "CONFLICT", message: "That job is already counted in this pool." });
      }

      await db.insert(countertopPoolJobs).values({
        poolId: pool.id,
        affiliateId,
        customerName: input.customerName,
        address: input.address ?? null,
        zip: input.zip ?? null,
        signedOffAt: new Date(),
        status: "signed",
      });
      return { ok: true };
    }),

  /** Owner or admin removes a job; it stops counting immediately. */
  cancelJob: protectedProcedure
    .input(z.object({ jobId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const [job] = await db
        .select()
        .from(countertopPoolJobs)
        .where(eq(countertopPoolJobs.id, input.jobId))
        .limit(1);
      if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Job not found." });
      const isAdmin = ctx.user?.role === "admin";
      if (!isAdmin) {
        const affiliateId = await requireAffiliateId(db, ctx.user);
        if (job.affiliateId !== affiliateId) {
          throw new TRPCError({ code: "FORBIDDEN", message: "That job belongs to another store." });
        }
      }
      if (job.status !== "cancelled") {
        await db
          .update(countertopPoolJobs)
          .set({ status: "cancelled", cancelledAt: new Date(), cancelledByUserId: ctx.user?.id ?? null })
          .where(eq(countertopPoolJobs.id, job.id));
      }
      return { ok: true };
    }),

  /** Admin: the whole pool, including each job's store. */
  adminGet: adminProcedure
    .input(z.object({ poolId: z.number().int().positive() }))
    .query(async ({ input }) => {
      const db = await requireDb();
      const pool = await loadPool(db, input.poolId);
      const jobs = await loadJobs(db, pool.id);
      const storeIds = Array.from(new Set(jobs.map((job) => job.affiliateId)));
      const stores = storeIds.length
        ? await db
            .select({ id: affiliates.id, storeName: affiliates.storeName })
            .from(affiliates)
            .where(inArray(affiliates.id, storeIds))
        : [];
      const storeNameById = new Map(stores.map((store) => [store.id, store.storeName]));
      return {
        pool,
        ...summarize(pool, jobs),
        jobs: jobs.map((job) => ({
          ...job,
          storeName: storeNameById.get(job.affiliateId) ?? `Store #${job.affiliateId}`,
        })),
      };
    }),

  /** Admin: mark the customer paid or unpaid. */
  adminMarkPaid: adminProcedure
    .input(z.object({ jobId: z.number().int().positive(), paid: z.boolean() }))
    .mutation(async ({ input }) => {
      const db = await requireDb();
      await db
        .update(countertopPoolJobs)
        .set({ status: input.paid ? "paid" : "signed", paidAt: input.paid ? new Date() : null })
        .where(eq(countertopPoolJobs.id, input.jobId));
      return { ok: true };
    }),

  /**
   * Admin: truck has a load and a target week. Request payment from every
   * signed job and start the five-business-day clock.
   */
  adminRequestPayment: adminProcedure
    .input(z.object({ poolId: z.number().int().positive(), targetWeek: z.string().trim().min(3).max(40) }))
    .mutation(async ({ input }) => {
      const db = await requireDb();
      const pool = await loadPool(db, input.poolId);
      const deadline = addBusinessDays(new Date(), PAYMENT_BUSINESS_DAYS);
      await db
        .update(countertopPools)
        .set({ status: "payment", targetWeek: input.targetWeek })
        .where(eq(countertopPools.id, pool.id));
      await db
        .update(countertopPoolJobs)
        .set({ paymentDeadline: deadline })
        .where(and(eq(countertopPoolJobs.poolId, pool.id), eq(countertopPoolJobs.status, "signed")));
      return { ok: true, deadline };
    }),

  /** Admin: date confirmed after the paid threshold is reached. */
  adminConfirmDate: adminProcedure
    .input(z.object({ poolId: z.number().int().positive(), confirmedDate: z.string().trim().min(8).max(20) }))
    .mutation(async ({ input }) => {
      const db = await requireDb();
      await db
        .update(countertopPools)
        .set({ status: "ordered", confirmedDate: input.confirmedDate })
        .where(eq(countertopPools.id, input.poolId));
      return { ok: true };
    }),
});
