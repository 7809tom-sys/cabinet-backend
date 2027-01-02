import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import {
  DESIGNER_ACCESS_PLAN_IDS,
  designerAccessPlan,
  designerAccessPlanChoices,
  formatPlanPrice,
  roleIsUnlimitedForTesting,
} from "@shared/designerAccessPlans";
import {
  canUseDesigner,
  consumeDesignerDesign,
  createDesignerAccessCheckout,
  designerAccessView,
  DesignerAccessError,
  ensureDesignerAccess,
  loadDesignerAccess,
  loadLatestDesignerPurchase,
  loadPhoneFreeUsed,
  markPhoneVerified,
} from "../lib/designerAccess";
import { loadFreeUsageGate } from "../lib/affiliateFreeUsage";
import { checkTwilioVerification, normalizePhoneE164, sendTwilioVerification } from "../lib/twilioVerify";

const ALLOWED_ORIGINS = /^https:\/\/([a-z0-9-]+\.)*(oldguyscabinetry\.com|cabinetdealz\.com|vercel\.app)$|^http:\/\/localhost(:\d+)?$/i;

/** Stripe returns the customer here. Only our own origins; anything else falls back to the main site. */
function requestOrigin(ctx: { req?: { headers?: Record<string, unknown> } }): string {
  const origin = (ctx.req?.headers?.origin as string | undefined) ?? "";
  return ALLOWED_ORIGINS.test(origin) ? origin : "https://www.oldguyscabinetry.com";
}

/** Turn a refusal into the tRPC code the client should branch on. */
function toTRPCError(error: unknown): never {
  if (error instanceof DesignerAccessError) {
    if (error.code === "phone_unverified") throw new TRPCError({ code: "FORBIDDEN", message: error.message });
    if (error.code === "no_designs_left") throw new TRPCError({ code: "PAYMENT_REQUIRED", message: error.message });
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

export const designerAccessRouter = router({
  /** The three consumer plans, priced from the one shared constant. */
  plans: publicProcedure.query(() =>
    designerAccessPlanChoices().map((plan) => ({
      id: plan.id,
      name: plan.name,
      amountCents: plan.amountCents,
      mode: plan.mode,
      interval: plan.interval,
      designsIncluded: plan.designsIncluded,
      tagline: plan.tagline,
      includes: plan.includes,
      priceLabel: formatPlanPrice(plan),
    })),
  ),

  /** Verification state and design balance for the signed-in user. */
  status: protectedProcedure.query(async ({ ctx }) => {
    // Staff accounts are never counted, so they always read as unlimited even
    // before a phone is verified.
    const staffUnlimited = roleIsUnlimitedForTesting(ctx.user.role);
    const overlay = <T extends { unlimited: boolean; designsRemaining: number | null }>(view: T) =>
      staffUnlimited ? { ...view, unlimited: true, designsRemaining: null } : view;

    const db = await getDb();
    if (!db) {
      const view = overlay(designerAccessView(null, new Date()));
      return { ...view, canUseDesigner: staffUnlimited, exempt: staffUnlimited, latestPurchase: null };
    }
    const row = await loadDesignerAccess(db, ctx.user.id);
    const view = overlay(designerAccessView(row, new Date(), row ? await loadPhoneFreeUsed(db, row) : undefined));
    // Staff and affiliates are not counted against the consumer allowance
    // (design.save applies the same rule), so Auto Design must not gate them.
    const exempt = staffUnlimited || (await loadFreeUsageGate(db, ctx.user)).affiliateId !== null;
    const latestPurchase = row ? await loadLatestDesignerPurchase(db, ctx.user.id) : null;
    return {
      ...view,
      canUseDesigner: staffUnlimited || canUseDesigner(view),
      exempt,
      latestPurchase: latestPurchase
        ? {
            planId: latestPurchase.planId,
            designsAdded: latestPurchase.designsAdded,
            amountCents: latestPurchase.amountCents,
            purchasedAt: latestPurchase.createdAt.toISOString(),
          }
        : null,
    };
  }),

  /**
   * Step 1: send the SMS code through Twilio Verify. The number is normalized
   * to E.164 first so the same number always hits the same Twilio record.
   */
  sendCode: protectedProcedure
    .input(z.object({ phone: z.string().trim().min(7).max(32) }))
    .mutation(async ({ input }) => {
      let phone: string;
      try {
        phone = normalizePhoneE164(input.phone);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "Enter a valid mobile number.",
        });
      }
      try {
        await sendTwilioVerification(phone);
      } catch (error) {
        console.error("[Designer access] Twilio could not send a code:", error instanceof Error ? error.message : String(error));
        throw new TRPCError({
          code: "BAD_GATEWAY",
          message: error instanceof Error ? error.message : "We could not send the code. Try again.",
        });
      }
      // Echo only the last four digits back, never the full number.
      return { sent: true as const, phoneLast4: phone.slice(-4) };
    }),

  /**
   * Step 2: check the code. A success records the verification and seeds the
   * three free designs, which is the permission that opens the designer.
   */
  verifyCode: protectedProcedure
    .input(z.object({ phone: z.string().trim().min(7).max(32), code: z.string().trim().min(4).max(10) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });

      let phone: string;
      try {
        phone = normalizePhoneE164(input.phone);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "Enter a valid mobile number.",
        });
      }

      let approved = false;
      try {
        approved = await checkTwilioVerification(phone, input.code.replace(/\D/g, ""));
      } catch (error) {
        console.error("[Designer access] Twilio could not check a code:", error instanceof Error ? error.message : String(error));
        throw new TRPCError({
          code: "BAD_GATEWAY",
          message: error instanceof Error ? error.message : "We could not verify that code. Try again.",
        });
      }
      if (!approved) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That code is incorrect or has expired." });
      }

      await ensureDesignerAccess(db, ctx.user.id);
      const row = await markPhoneVerified(db, ctx.user.id, phone);
      const view = designerAccessView(row, new Date(), await loadPhoneFreeUsed(db, row));
      return { ...view, canUseDesigner: canUseDesigner(view) };
    }),

  /**
   * Spend one design. Call before saving/exporting a design so the allowance is
   * enforced server-side rather than only in the UI.
   */
  consumeDesign: protectedProcedure.mutation(async ({ ctx }) => {
    // Staff accounts spend nothing.
    if (roleIsUnlimitedForTesting(ctx.user.role)) {
      return { unlimited: true, designsRemaining: null, usedFreeDesign: false, canUseDesigner: true };
    }
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });
    try {
      const result = await consumeDesignerDesign(db, ctx.user.id);
      return { ...result, canUseDesigner: true };
    } catch (error) {
      return toTRPCError(error);
    }
  }),

  /** Start Stripe Checkout for one of the three plans. */
  startCheckout: protectedProcedure
    .input(z.object({ plan: z.enum(DESIGNER_ACCESS_PLAN_IDS) }))
    .mutation(async ({ ctx, input }) => {
      const plan = designerAccessPlan(input.plan);
      if (!plan) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown plan." });
      const origin = requestOrigin(ctx);
      try {
        return await createDesignerAccessCheckout({
          userId: ctx.user.id,
          planId: plan.id,
          customerEmail: ctx.user.email,
          successUrl: `${origin}/plans?access=success&plan=${plan.id}&session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${origin}/plans?access=cancelled&plan=${plan.id}`,
        });
      } catch (error) {
        console.error(
          "[Designer access] Stripe checkout could not start:",
          error instanceof Error ? error.message : String(error),
        );
        throw new TRPCError({ code: "BAD_GATEWAY", message: "Stripe checkout could not start. Please try again." });
      }
    }),
});
