/**
 * Countertop billing by delivery state: the admin list of states with a
 * "Bill the countertop automatically with the order" checkbox, and the public
 * read checkout uses to show the right copy. Every state starts unticked.
 * Changing a state takes effect on the next order, with no deploy.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { getDb } from "../db";
import { adminProcedure, publicProcedure, router } from "../_core/trpc";
import {
  COUNTERTOP_BILLING_STATES,
  normalizeCountertopStateCode,
} from "../../shared/countertopBilling";
import {
  CountertopBillingSchemaMissing,
  readAutoBillStates,
  setStateAutoBill,
  stateBillsCountertopWithOrder,
} from "../lib/countertopBillingStore";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });
  return db;
}

export const countertopBillingRouter = router({
  /** Admin: every state with its checkbox. schemaReady is false until docs/sql/0312 is run. */
  states: adminProcedure.query(async () => {
    const db = await requireDb();
    const { states, schemaReady } = await readAutoBillStates(db);
    const ticked = new Set(states);
    return {
      schemaReady,
      states: COUNTERTOP_BILLING_STATES.map((row) => ({ ...row, autoBill: ticked.has(row.code) })),
    };
  }),

  /** Admin: tick or untick one state. */
  setState: adminProcedure
    .input(z.object({ state: z.string().min(2).max(32), autoBill: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      const code = normalizeCountertopStateCode(input.state);
      if (!code) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a US state." });
      const db = await requireDb();
      try {
        await setStateAutoBill(db, { state: code, autoBill: input.autoBill, userId: ctx.user?.id ?? null });
      } catch (error) {
        if (error instanceof CountertopBillingSchemaMissing) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
        }
        throw error;
      }
      return { state: code, autoBill: input.autoBill };
    }),

  /** Checkout: does this delivery state bill the countertop with the order? Unknown or unset is false. */
  forState: publicProcedure
    .input(z.object({ state: z.string().max(32).nullable().optional() }))
    .query(async ({ input }) => {
      const code = normalizeCountertopStateCode(input.state);
      if (!code) return { state: null, autoBill: false };
      const db = await getDb();
      if (!db) return { state: code, autoBill: false };
      return { state: code, autoBill: await stateBillsCountertopWithOrder(db, code) };
    }),
});
