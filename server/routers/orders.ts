import { z } from "zod";
import { eq, and, or, desc, inArray, like, sql, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { publicProcedure, protectedProcedure, adminProcedure, router } from "../_core/trpc";
import { ensureAffiliatePipelineDeal } from "../lib/crmPipelineAttach";
import { stampCrmDealsFromLinkedDesigns } from "../lib/crmDesignSavedStamps";
import { resolvePresentation } from "../lib/presentation";
import { assertNoPreviewSuppliers } from "../lib/distributorPreview";
import { approvingAffiliateForContractor } from "../lib/contractorApprovingAffiliate";
import { contractorOrderStoreDecision } from "../lib/contractorOrderStore";
import { getDb, hasPositivePublishedCabinetPrice, notInConflict } from "../db";
import {
  cabinets,
  distributorSkus,
  doorStyles,
  distributors,
  orderRequests,
  orderClosures,
  users,
  kitchenDesigns,
  crmDealDesigns,
  affiliates,
  codeAliases,
  crmDeals,
  vendorProducts,
  hardwareShippingProfiles,
  pelicanCategoryMarkups,
  coupons,
  type OrderLineItem,
} from "../../drizzle/schema";
import { pelicanProducts } from "../../drizzle/pelicanSchema";
import { normalizeReferralCode } from "@shared/affiliate";
import { claimAutoDesignCredit, findAutoDesignCredit, type AutoDesignCredit } from "../lib/autoDesignCredit";
import { evaluateCoupon, normalizeCouponCode, type CouponRule } from "@shared/coupons";
import { NO_DISTRIBUTOR_SKU_MAPPED, resolveDistributorPoLine } from "@shared/distributorPoLine";
import { fetchDistributorPoCatalog } from "../lib/distributorPoCatalog";
import { resolveLineDistributorId } from "../lib/distributorOrderEmail";
import { emitCrmEvent } from "../_core/crmWebhook";
import { validateFamilyLock } from "@shared/familyLock";
import { checkoutLineDescription, composeDoorStyleLabel, doorStyleOwnName, lineColorFinishLabel, orderStyleSummary } from "@shared/orderStyleLabel";
import { loadDoorStyleLabels } from "../lib/doorStyleLabels";
import {
  buildCodeIndex,
  matchCode,
  canonicalize,
  parseOrderCsv,
  type CabinetCodeRecord,
  type CodeMatch,
} from "@shared/codeMatch";
import { invokeLLM } from "../_core/llm";
import { sellPriceForTier } from "@shared/margins";
import { resolvePricingFor } from "@shared/pricingTier";
import { getPricingSettings } from "../db";
import { affiliateContractorCostContextForContractorUser, getPricingSettingsForViewer, withAffiliateContractorUnitPrice } from "../lib/affiliateContractorPricing";
import { affiliateStyleBranding } from "../../drizzle/schema";
import { loadAffiliateStorefrontPricing } from "../lib/affiliateStorefrontPricing";
import { affiliateStorefrontSale, dollarsToCents } from "../lib/affiliateTierPricing";
import { buildAffiliateOrderPersistence } from "@shared/affiliateOrderAlias";
import { createCheckoutSession, createCountertopBalanceSession, getStripe } from "../stripe";
import type Stripe from "stripe";
import { sendEmail } from "../email";
import { sendAffiliateCustomerEmail } from "../lib/affiliateSender";
import { orderPaymentLinkAmounts, paymentLinkTotalCents, resolvePaymentLinkAmount } from "../lib/orderPaymentLinkAmounts";
import { composeOrderPaymentLinkEmail, type PaymentLinkEmailItem } from "../lib/orderPaymentLinkEmail";
import { canSendOrderPaymentLink } from "../lib/orderPaymentLinkPolicy";
import { createOrderDesignPdf, loadPublicDesignImage, savedDesignPdfInput } from "../lib/orderDesignPdf";
import { createOrderInvoicePdf } from "../lib/orderInvoicePdf";
import { logPaymentLinkEmailed } from "../lib/orderPaymentLinkCrm";
import { listPaymentLinkSends, recordPaymentLinkSend } from "../lib/orderPaymentLinkRecord";
import { couponChoiceLabel, listPaymentLinkCoupons, retrievePaymentLinkCoupon } from "../lib/paymentLinkCoupons";
import { canPlaceSampleOrder, lineClaimsSample } from "../../shared/samples";
import { resolveAffiliateAccess } from "../lib/affiliateAccess";
import { canConfirmOrder, orderActorError, readOrderAccessToken } from "../lib/orderActorGuard";
import { freightItemsHash, freightQuoteDestinationAddressHash, verifyFreightQuoteToken } from "../_core/freightQuoteToken";
import { freightQuoteItemsForOrder } from "../lib/freightQuoteOrderIdentity";
import { normalizeFreightQuoteDeliveryAddress } from "@shared/freightQuoteAddress";
import { calcSalesTax } from "@shared/usSalesTax";
import { isTemporaryOneDollarCheckoutTestItem, isTemporaryOneDollarFreeShippingOrder } from "@shared/temporaryCheckoutTest";
import { isCatalogFreeShippingFlag } from "@shared/freeShippingItem";
import { isCatalogFreeShippingIdentity, loadCatalogFreeShippingIndex } from "../lib/catalogFreeShipping";
import { CabinetFreeShippingSchemaError, isMissingFreeShippingColumn } from "../lib/cabinetFreeShippingSchema";
import { isStagingTestHost } from "@shared/stagingTestMode";
import { HARDWARE_LINE_CODE, hardwareProfileIsComplete, hardwareVendorOriginZip } from "@shared/hardwareCommerce";
import { filterOpenOriginZips } from "@shared/warehouseOpen";
import { closedWarehouseZipsByDistributor } from "../lib/warehouseRecords";
import { affiliatePelicanUnitPrice, pelicanRecordIsOrderable } from "../lib/affiliateNonCabinetPrice";
import { loadHardwareCategoryAffiliateBps, storeHardwareLinePrice, storeHardwareMarkupBps, storeHardwareSubtotalCents, storeHardwareUnitPrice } from "../lib/storeHardwarePrice";
import { hardwareValuePackUnitPriceCents, validateHardwareValuePackGroup } from "@shared/hardwareValuePacks";
import {
  itemUsesExistingCarrierQuote,
  quoteShippingByRules,
  type ShippingItemInput,
} from "@shared/shippingRules";
import { canCaptureShippingPayment, resolveShippingQuoteStatus } from "../lib/shippingQuotePaths";
import { callerCanReadOrder, generateOrderAccessToken } from "../lib/orderAccess";
import { enrichAdminOrderRows, loadAdminOrderDetail } from "../lib/adminOrderRead";
import { joinUniqueLabels } from "../lib/orderMoney";
import { persistOrderCostSnapshot, readOrderCostSnapshots, withDistributorCostSnapshots } from "../lib/orderCostSnapshot";
import { orderSchemaProcedureError } from "../lib/orderSchemaGuard";
import { canAccessOrderPalletPhoto, readPalletPhotoForOrder, storeOrderPalletPhoto } from "../lib/orderPalletPhoto";
import { verifiedEmailResponseFields } from "../lib/orderVerifiedEmailResponse";
import { queuePelicanSlabQuoteEmails } from "../lib/pelicanSlabQuoteEmail";
import { ensureCountertopQuoteForOrder } from "../lib/countertopQuoteIntake";
import {
  countertopAmountsForOrder,
  countertopTotalCents,
  isCountertopOrderLine,
  normalizeCountertopStateCode,
} from "@shared/countertopBilling";
import {
  orderAmountsDueNow,
  readCountertopChargeView,
  recordOrderCountertopBilling,
  rememberCountertopSession,
  stateBillsCountertopWithOrder,
} from "../lib/countertopBillingStore";
import { recordCartReminderOrder } from "../lib/cartReminders/store";
import { adminMarkOrderPaid, attachOrderFulfillmentOverlay, backfillOrderCrm, markOrderShipped, markOrderSigned, markOrderVerified, notifyOrderDistributors, onOrderPlaced } from "../lib/orderSideEffects";
import { readStripeChargeFacts } from "../lib/stripeChargeFacts";
import { choosePromotedPrice, type PricedCandidate } from "@shared/vendorPromotions";
import { loadActivePromotionRules, loadPublishedCabinetPriceRows, priceLineWithPromotion } from "../vendorPromotionPricing";

// Map the order tierEnum to the shared PricingTier.
const orderTier = (t: "Wholesale" | "Contractor" | "Homeowner") =>
  t === "Wholesale" ? ("wholesale" as const) : t === "Contractor" ? ("contractor" as const) : ("homeowner" as const);

/** Drizzle's MySQL driver returns the affected-row count on the statement header. */
function affectedRowsOf(result: unknown): number {
  const header = (Array.isArray(result) ? result[0] : result) as
    | { affectedRows?: number; rowsAffected?: number }
    | undefined;
  return Number(header?.affectedRows ?? header?.rowsAffected ?? 0);
}

/**
 * Accept a saved-plan link only when the caller owns that plan, is an
 * administrator, or is an authorized team member of the plan's affiliate.
 * The client-provided value is an association hint, never an authorization
 * decision or a source of document access on its own.
 */
async function resolveAuthorizedKitchenDesignId(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  user: { id: number; email: string | null; role: string } | null | undefined,
  requestedDesignId: number | undefined,
	expectedAffiliateId: number | null,
): Promise<number | null> {
  if (!requestedDesignId) return null;
  if (!user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in before associating an order with a saved plan." });
  }
  const [design] = await db
    .select({ id: kitchenDesigns.id, userId: kitchenDesigns.userId, affiliateId: kitchenDesigns.affiliateId })
    .from(kitchenDesigns)
    .where(eq(kitchenDesigns.id, requestedDesignId))
    .limit(1);
  if (!design) throw new TRPCError({ code: "NOT_FOUND", message: "Saved plan not found." });
	if (design.affiliateId !== expectedAffiliateId) {
	  throw new TRPCError({ code: "PRECONDITION_FAILED", message: "This saved plan belongs to a different store. Open the original store before ordering it." });
	}
  if (user.role === "admin" || design.userId === user.id) return design.id;

  const affiliateAccess = await resolveAffiliateAccess(db, user);
  const isAuthorizedAffiliateTeam = design.affiliateId != null
    && affiliateAccess?.affiliateId === design.affiliateId
    && (affiliateAccess.isOwner || affiliateAccess.accessDesigner || affiliateAccess.accessCrm);
  if (isAuthorizedAffiliateTeam) return design.id;

  throw new TRPCError({ code: "FORBIDDEN", message: "You cannot associate this order with another customer's saved plan." });
}

// ─── Shared types surfaced to the client ───────────────────────────────────────
export type RecAddOn = {
  id: number;
  masterCode: string;
  description: string;
  subCategory: string | null;
  width: number | null;
  height: number | null;
  depth: number | null;
  unitPrice: number | null;
};

export type ExtractedLine = {
  rawCode: string;
  normalized: string;
  qty: number;
  cabinetId: number | null;
  masterCode: string | null;
  description: string | null;
  matched: boolean;
  confidence: CodeMatch["confidence"];
};

// Load the active master-code list once per request for matching.
async function loadCodeRecords(): Promise<CabinetCodeRecord[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({
      id: cabinets.id,
      masterCode: cabinets.masterCode,
      description: cabinets.description,
      category: cabinets.category,
    })
    .from(cabinets)
    .where(and(eq(cabinets.isActive, true), notInConflict()));
  return rows;
}

/**
 * Cart lines retain the actual source-master code selected in Designer. A
 * public catalog alias can intentionally hide that source-specific master from
 * browsing, but must not make an active, priced Cart line unrecognized at
 * Order Review. This narrow lookup restores only literal requested codes; it
 * does not broaden public catalog, OCR, or fuzzy matching visibility.
 */
async function loadExactCartCodeRecords(rawCodes: string[]): Promise<CabinetCodeRecord[]> {
  const db = await getDb();
  const codes = Array.from(new Set(rawCodes.map((code) => code.trim()).filter(Boolean)));
  if (!db || codes.length === 0) return [];
  return db
    .select({
      id: cabinets.id,
      masterCode: cabinets.masterCode,
      description: cabinets.description,
      category: cabinets.category,
    })
    .from(cabinets)
    .where(and(
      inArray(cabinets.masterCode, codes),
      eq(cabinets.isActive, true),
      sql`${cabinets.conflictStatus} <> 'conflict'`,
      hasPositivePublishedCabinetPrice(),
    ));
}

function toExtractedLine(match: CodeMatch, qty: number): ExtractedLine {
  return {
    rawCode: match.rawCode,
    normalized: match.normalized,
    qty: Math.max(1, Math.round(qty || 1)),
    cabinetId: match.cabinetId,
    masterCode: match.masterCode,
    description: match.description,
    matched: match.matched,
    confidence: match.confidence,
  };
}

// Load persisted manual-fix aliases as a canonical-raw-code -> cabinet record map.
// Two-tier: global aliases (userId=NULL, set by admin) apply to everyone;
// per-user aliases (userId=<id>) override globals for that specific user.
// Only aliases whose target cabinet is still active are included.
async function loadAliasMap(
  records: CabinetCodeRecord[],
  userId?: number | null
): Promise<Map<string, CabinetCodeRecord>> {
  const db = await getDb();
  const map = new Map<string, CabinetCodeRecord>();
  if (!db) return map;
  const byId = new Map(records.map((r) => [r.id, r]));
  // Load global aliases first (userId IS NULL)
  const globalRows = await db
    .select({ rawCodeCanon: codeAliases.rawCodeCanon, cabinetId: codeAliases.cabinetId })
    .from(codeAliases)
    .where(sql`${codeAliases.userId} IS NULL`);
  for (const a of globalRows) {
    const rec = byId.get(a.cabinetId);
    if (rec) map.set(a.rawCodeCanon, rec);
  }
  // If a user is logged in, load their private aliases and let them override globals
  if (userId) {
    const userRows = await db
      .select({ rawCodeCanon: codeAliases.rawCodeCanon, cabinetId: codeAliases.cabinetId })
      .from(codeAliases)
      .where(eq(codeAliases.userId, userId));
    for (const a of userRows) {
      const rec = byId.get(a.cabinetId);
      if (rec) map.set(a.rawCodeCanon, rec); // overrides global if same key
    }
  }
  return map;
}

// Match a list of {code, qty} pairs against the master catalog, honoring any
// persisted manual-fix aliases first. Pass userId to include that user's private aliases.
async function matchPairs(
  pairs: { code: string; qty: number }[],
  userId?: number | null
): Promise<ExtractedLine[]> {
  const records = await loadCodeRecords();
  const exactCartRecords = await loadExactCartCodeRecords(pairs.map((pair) => pair.code));
  // Append exact requested identities after canonical records so they win the
  // literal-master lookup, while all non-exact matching retains canonical rules.
  const matchableRecords = [...records, ...exactCartRecords];
  const index = buildCodeIndex(matchableRecords);
  const aliasMap = await loadAliasMap(matchableRecords, userId);
  return pairs.map((p) => toExtractedLine(matchCode(p.code, index, aliasMap), p.qty));
}

const tierEnum = z.enum(["Wholesale", "Contractor", "Homeowner"]);

const lineItemInput = z.object({
  cabinetId: z.number().nullable(),
  masterCode: z.string().max(64),
  rawCode: z.string().max(128).optional(),
  description: z.string().max(512),
  qty: z.number().int().min(1).max(999),
  unitPrice: z.number().nullable().optional(),
  linePrice: z.number().nullable().optional(),
  doorStyle: z.string().max(128).nullable().optional(),
  styleId: z.number().nullable().optional(),
  distributorId: z.number().int().positive().nullable().optional(),
  productKind: z.enum(["surface", "hardware"]).nullable().optional(),
  category: z.string().max(128).nullable().optional(),
  pelicanProductId: z.number().int().positive().nullable().optional(),
  vendorProductId: z.number().int().positive().nullable().optional(),
  valuePackId: z.string().trim().min(1).max(80).nullable().optional(),
  valuePackTemplate: z.enum(["starter", "kitchen", "bath"]).nullable().optional(),
  valuePackRole: z.enum(["knob", "pull"]).nullable().optional(),
  tier: tierEnum.nullable().optional(),
  matched: z.boolean(),
});

// Generate a human-friendly request number: CD-<yyyymmdd>-<rand>.
function makeRequestNumber(): string {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `CD-${stamp}-${rand}`;
}

type PaymentLinkUser = { id: number; role: string; email: string | null; name?: string | null };

type PaymentLinkOptions = {
  offerText?: string | null;
  couponId?: string | null;
};

function stripeCoupons() {
  const stripe = getStripe();
  return {
    coupons: {
      list: (params: { limit: number }) => stripe.coupons.list({ limit: params.limit }),
      retrieve: (id: string) => stripe.coupons.retrieve(id),
    },
  };
}

function paymentLinkInvoiceItems(lines: OrderLineItem[] | null | undefined): PaymentLinkEmailItem[] {
  return (lines ?? []).flatMap((line) => {
    const qty = Math.max(1, Math.floor(Number(line.qty) || 1));
    const dollars = line.linePrice ?? (line.unitPrice != null ? Number(line.unitPrice) * qty : 0);
    const amountCents = Math.round((Number.isFinite(Number(dollars)) ? Number(dollars) : 0) * 100);
    const description = (line.description || line.masterCode || "Item").trim();
    if (!description) return [];
    return [{ description: description.slice(0, 240), qty, amountCents: Math.max(0, amountCents) }];
  });
}

/**
 * Create a hosted Stripe Checkout for an unpaid order and email the customer a
 * friendly payment nudge. Shared by the admin order page and the affiliate's
 * order card, so both produce the same link, amount and copy.
 *
 * Authorization is checked here, not only by the route: an admin may act on any
 * order; an affiliate only on an order from the store they own. The email goes
 * through the store's own mailbox when one is configured, which keeps the
 * customer's receipt and reply-to with the business they bought from.
 *
 * A mail failure never loses the link: the URL is returned either way and the
 * caller can copy it for texting.
 */
async function createOrderPaymentLink(
  ctx: { user: PaymentLinkUser },
  orderId: number,
  requestedCents?: number,
  requestedEmail?: string,
  options?: PaymentLinkOptions,
): Promise<{
  url: string;
  emailedTo: string | null;
  viaAffiliate: boolean;
  amountCents: number;
  sentAt: string | null;
  designPdfAttached: boolean;
  offerText: string | null;
  couponLabel: string | null;
  recorded: boolean;
  crmLogged: boolean;
}> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });
  const [order] = await db
    .select({
      id: orderRequests.id,
      requestNumber: orderRequests.requestNumber,
      totalAmount: orderRequests.totalAmount,
      freightQuoteCents: orderRequests.freightQuoteCents,
      taxAmount: orderRequests.taxAmount,
      deliveryMethod: orderRequests.deliveryMethod,
      paidAt: orderRequests.paidAt,
      userId: orderRequests.userId,
      originatorEmail: orderRequests.originatorEmail,
      originatorName: orderRequests.originatorName,
      originatorPhone: orderRequests.originatorPhone,
      styleName: orderRequests.styleName,
      kitchenDesignId: orderRequests.kitchenDesignId,
      lineItems: orderRequests.lineItems,
      affiliateId: orderRequests.affiliateId,
      shippingState: orderRequests.shippingState,
      zip: orderRequests.zip,
      taxState: orderRequests.taxState,
    })
    .from(orderRequests)
    .where(eq(orderRequests.id, orderId))
    .limit(1);
  if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found." });

  const access = ctx.user.role === "admin"
    ? null
    : await resolveAffiliateAccess(db, ctx.user);
  if (!canSendOrderPaymentLink({
    userRole: ctx.user.role,
    orderAffiliateId: order.affiliateId ?? null,
    access,
  })) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only this store's owner or a Old Guys Cabinetry admin can send a payment link for this order.",
    });
  }
  if (order.paidAt) {
    throw new TRPCError({ code: "CONFLICT", message: "This order is already paid." });
  }
  // Resolve the customer email: explicit input, then the order's stored
  // address, then the signed-in account. Orders created without an
  // originatorEmail ("No order email set" in the admin page) still have a user
  // row, and the payment link has to reach it.
  let email = (requestedEmail ?? order.originatorEmail ?? "").trim();
  if (!email && order.userId) {
    const [account] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, order.userId))
      .limit(1);
    email = (account?.email ?? "").trim();
  }
  if (email && !order.originatorEmail) {
    await db.update(orderRequests).set({ originatorEmail: email }).where(eq(orderRequests.id, order.id));
  }
  // totalAmount is the merchandise subtotal. Normal checkout also collects the
  // quoted freight (zero for pickup) and sales tax, so the payment link must
  // use the same total or the order is left underpaid. An admin-issued coupon
  // is stored separately in the commerce snapshot; both disappear from the
  // amount due here. An explicit lower amount is a partial payment and is
  // capped at the full amount due.
  const snapshot = await readOrderCostSnapshots(db, [order.id]);
  const commerce = snapshot.commerce.find((row) => row.orderRequestId === order.id);
  const orderDiscountCents = dollarsToCents(commerce?.discountAmount) ?? 0;
  // A countertop pending confirmation (or already paid on its own) stays out
  // of this link. It is charged with the countertop payment link instead.
  const countertop = await readCountertopChargeView(db, order.id, { ...order, discountCents: orderDiscountCents });
  const amounts = orderAmountsDueNow(orderPaymentLinkAmounts({
    ...order,
    discountCents: orderDiscountCents,
  }), countertop.status, countertop.amounts);
  const resolved = resolvePaymentLinkAmount(amounts, requestedCents);
  if (!resolved.ok) {
    const message = resolved.reason === "no_total"
      ? (countertop.status === "pending"
        ? "This order is only a countertop pending confirmation. Use the countertop payment link."
        : "This order has no payable total.")
      : resolved.reason === "exceeds_due"
        ? "The payment amount cannot be more than the amount due."
        : "Enter a payment amount greater than $0.00.";
    throw new TRPCError({ code: "BAD_REQUEST", message });
  }
  const { paymentCents, partial } = resolved;
  const stripeLines = partial
    ? [{ description: `Partial payment - order ${order.requestNumber}`, quantity: 1, unitPriceCents: paymentCents }]
    : [
      { description: `Order ${order.requestNumber} - merchandise`, quantity: 1, unitPriceCents: amounts.merchandiseCents },
      ...(amounts.freightCents > 0 ? [{ description: "Freight", quantity: 1, unitPriceCents: amounts.freightCents }] : []),
      ...(amounts.taxCents > 0 ? [{ description: "Sales tax", quantity: 1, unitPriceCents: amounts.taxCents }] : []),
    ].filter((line) => line.unitPriceCents > 0);

  const offerText = options?.offerText?.trim() || null;
  let couponId: string | null = null;
  let couponName: string | null = null;
  let couponLabel: string | null = null;
  if (options?.couponId?.trim()) {
    const coupon = await retrievePaymentLinkCoupon(stripeCoupons, options.couponId ?? "");
    if (!coupon) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "That Stripe coupon is not available." });
    }
    couponId = coupon.id;
    couponName = coupon.name;
    couponLabel = couponChoiceLabel(coupon);
  }

  const [store] = order.affiliateId == null
    ? []
    : await db
      .select({ storeName: affiliates.storeName, slug: affiliates.slug })
      .from(affiliates)
      .where(eq(affiliates.id, order.affiliateId))
      .limit(1);
  const brand = store?.storeName?.trim() || "Old Guys Cabinetry";
  const items = paymentLinkInvoiceItems(order.lineItems as OrderLineItem[] | null);
  let designPdf: Buffer | null = null;
  let designName: string | null = null;
  let invoicePdf: Buffer;
  try {
  if (order.kitchenDesignId) {
    const [design] = await db
      .select({
        name: kitchenDesigns.name,
        roomLabel: kitchenDesigns.roomLabel,
        roomType: kitchenDesigns.roomType,
        placedCabinets: kitchenDesigns.placedCabinets,
        thumbnailUrl: kitchenDesigns.thumbnailUrl,
      })
      .from(kitchenDesigns)
      .where(eq(kitchenDesigns.id, order.kitchenDesignId))
      .limit(1);
    const designInput = savedDesignPdfInput(design, order.styleName);
    if (designInput) {
      designInput.brand = brand;
      designInput.preview = await loadPublicDesignImage(design?.thumbnailUrl);
      designPdf = await createOrderDesignPdf(designInput);
      designName = designInput.designName;
    }
  }
  invoicePdf = await createOrderInvoicePdf({
    invoiceNumber: order.requestNumber,
    orderNumber: order.requestNumber,
    issuedOn: new Date().toISOString().slice(0, 10),
    customerName: order.originatorName?.trim() || "Customer",
    customerEmail: email || null,
    brand,
    lines: items,
    merchandiseCents: amounts.merchandiseCents,
    freightCents: amounts.freightCents,
    taxCents: amounts.taxCents,
    totalCents: paymentLinkTotalCents(amounts),
    offerText,
    couponLabel,
  });
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[Orders] Payment link documents could not be built:", error instanceof Error ? error.message : String(error));
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The invoice could not be prepared." });
  }
  const attachments = [
    { filename: `Invoice-${order.requestNumber}.pdf`, content: invoicePdf, contentType: "application/pdf" },
    ...(designPdf
      ? [{ filename: `Design-${order.requestNumber}.pdf`, content: designPdf, contentType: "application/pdf" }]
      : []),
  ];

  const origin = "https://www.oldguyscabinetry.com";
  const accountPath = store?.slug ? `/store/${store.slug}/account` : "/account";

  try {
    const { url } = await createCheckoutSession({
      orderId: order.id,
      orderNumber: order.requestNumber,
      userId: order.userId ?? 0,
      customerEmail: email || undefined,
      customerName: order.originatorName ?? undefined,
      affiliateId: order.affiliateId ?? null,
      lineItems: stripeLines,
      // A partial payment is already an explicit amount; applying the order
      // coupon on top would discount the link a second time. A Stripe coupon
      // the sender picks in the confirm dialog is separate and still applies.
      discountCents: partial ? 0 : amounts.discountCents,
      couponCode: partial ? null : commerce?.couponCode ?? null,
      couponId,
      successUrl: `${origin}${accountPath}?payment=success`,
      cancelUrl: `${origin}${accountPath}?payment=cancelled`,
    });

    const message = composeOrderPaymentLinkEmail({
      order: { ...order, originatorEmail: email || null },
      storeName: store?.storeName,
      amounts,
      paymentCents,
      url,
      extras: {
        items,
        offerText,
        couponLabel,
        invoiceAttached: true,
        designAttached: designPdf != null,
        designName,
      },
    });
    let emailedTo: string | null = null;
    let viaAffiliate = false;
    if (message) {
      try {
        const sent = order.affiliateId != null
          ? await sendAffiliateCustomerEmail(db, {
            affiliateId: order.affiliateId,
            to: message.to,
            subject: message.subject,
            text: message.text,
            html: message.html,
            attachments,
            invoice: true,
          })
          : await sendEmail({ ...message, attachments });
        if (sent.success) {
          emailedTo = message.to;
          // Only the affiliate delivery result carries the transport flag.
          viaAffiliate = Boolean((sent as { viaAffiliate?: boolean }).viaAffiliate);
        } else {
          console.warn(`[Orders] Payment link email to ${message.to} failed: ${sent.error ?? "unknown"}`);
        }
      } catch (mailError) {
        console.warn("[Orders] Payment link email could not be sent:", mailError instanceof Error ? mailError.message : String(mailError));
      }
    }
    let recorded = false;
    let crmLogged = false;
    const sentAt = emailedTo ? new Date() : null;
    if (emailedTo && sentAt) {
      const saved = await recordPaymentLinkSend(db, {
        orderId: order.id,
        sentAt,
        sentByUserId: ctx.user.id,
        sentByName: ctx.user.name?.trim() || null,
        emailedTo,
        amountCents: paymentCents,
        paymentUrl: url,
        offerText,
        stripeCouponId: couponId,
        stripeCouponName: couponName,
        designPdfAttached: designPdf != null,
      });
      recorded = saved.recorded;
      const crm = await logPaymentLinkEmailed(db, {
        affiliateId: order.affiliateId ?? null,
        ownerUserId: ctx.user.id,
        orderId: order.id,
        requestNumber: order.requestNumber,
        contactName: order.originatorName ?? null,
        contactEmail: emailedTo,
        contactPhone: order.originatorPhone ?? null,
        estimatedValue: (paymentLinkTotalCents(amounts) / 100).toFixed(2),
        sentAtIso: sentAt.toISOString(),
        amountCents: paymentCents,
        url,
        offerText,
        couponLabel,
      });
      crmLogged = crm.crmLogged;
    }
    return {
      url,
      emailedTo,
      viaAffiliate,
      amountCents: paymentCents,
      sentAt: sentAt ? sentAt.toISOString() : null,
      designPdfAttached: designPdf != null,
      offerText,
      couponLabel,
      recorded,
      crmLogged,
    };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[Orders] Could not create a payment link:", error instanceof Error ? error.message : String(error));
    throw new TRPCError({ code: "BAD_GATEWAY", message: "Stripe could not create a payment link." });
  }
}

export const ordersRouter = router({
  // ─── OCR: image → cabinet codes + quantities ──────────────────────────────
  // Accepts a data URL (data:image/...;base64,...) or a public image URL. Calls
  // the vision LLM to read cabinet codes + quantities off a quote/spec sheet,
  // then matches each extracted code against the master catalog. Returns matched
  // and unmatched lines for the review UI. No record is persisted here.
  extractFromImage: publicProcedure
    .input(
      z.object({
        imageUrl: z.string().min(1), // data URL or https URL
      })
    )
    .mutation(async ({ input, ctx }) => {
      const userId = (ctx as { user?: { id?: number } }).user?.id ?? null;
      let lines: { code: string; qty: number }[] = [];
      try {
        const result = await invokeLLM({
          messages: [
            {
              role: "system",
              content:
                "You are a parser for kitchen cabinet order sheets. Extract every cabinet line item you can read. A cabinet code is a short alphanumeric token like B24, B-24, DB24-3, W3030, W-30-30, SB36, BBC45, VSB-30, ADA-B-24. Quantity is the count for that line (default 1 if not shown). Ignore prices, totals, addresses, and non-cabinet text. Return strictly the JSON schema provided.",
            },
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: "Read this cabinet order/quote sheet and list every cabinet code with its quantity.",
                },
                {
                  type: "image_url",
                  image_url: { url: input.imageUrl, detail: "high" },
                },
              ],
            },
          ],
          maxTokens: 2000,
          outputSchema: {
            name: "cabinet_order_extraction",
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                items: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      code: { type: "string" },
                      qty: { type: "number" },
                    },
                    required: ["code", "qty"],
                  },
                },
              },
              required: ["items"],
            },
            strict: true,
          },
        });

        const content = result.choices?.[0]?.message?.content;
        const text = typeof content === "string" ? content : "";
        const parsed = JSON.parse(text || "{}") as {
          items?: { code?: string; qty?: number }[];
        };
        lines = (parsed.items ?? [])
          .map((i) => ({ code: String(i.code ?? "").trim(), qty: Number(i.qty ?? 1) }))
          .filter((i) => i.code.length > 0);
      } catch (err) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message:
            "Could not read cabinet codes from that image. Try a clearer photo or use CSV import.",
        });
      }

      const extracted = await matchPairs(lines, userId);
      return {
        lines: extracted,
        matchedCount: extracted.filter((l) => l.matched).length,
        unmatchedCount: extracted.filter((l) => !l.matched).length,
      };
    }),

  // ─── CSV bulk import: "code,qty" rows → matched lines ──────────────────────
  extractFromCsv: publicProcedure
    .input(z.object({ csv: z.string().min(1).max(200_000) }))
    .mutation(async ({ input, ctx }) => {
      const userId = (ctx as { user?: { id?: number } }).user?.id ?? null;
      const rows = parseOrderCsv(input.csv);
      if (rows.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "No rows found. Use a CSV with a 'code' column (and optional 'qty').",
        });
      }
      const extracted = await matchPairs(rows);
      return {
        lines: extracted,
        matchedCount: extracted.filter((l) => l.matched).length,
        unmatchedCount: extracted.filter((l) => !l.matched).length,
      };
    }),

  // ─── Touch-up kit lookup (checkout add-on suggestion) ──────────────────────
  // Resolves the touch-up kit accessory so the checkout flow can suggest it as a
  // one-click add. Returns null if no buyable kit exists. Matched by master code
  // "TUK"; falls back to an Accessory whose description mentions "touch-up".
  touchUpKit: publicProcedure.query(async () => {
    const db = await getDb();
    if (!db) return null;
    const rows = await db
      .select({
        id: cabinets.id,
        masterCode: cabinets.masterCode,
        description: cabinets.description,
        category: cabinets.category,
        isActive: cabinets.isActive,
      })
      .from(cabinets)
      .where(eq(cabinets.masterCode, "TUK"))
      .limit(1);
    const kit = rows[0];
    if (!kit || kit.isActive === false) return null;
    return {
      id: kit.id,
      masterCode: kit.masterCode,
      description: kit.description ?? "Touch-Up Kit",
    };
  }),

  // ─── Checkout recommendation engine ───────────────────────────────────────
  // Cart/order-aware accessory recommendations, strictly scoped to the order's
  // chosen door style (so we never suggest an item that isn't buyable in that
  // family). Returns priced groups the Order Review step can offer as one-click
  // adds. cabinetIds are the lines already on the order; recommendations that are
  // already on the order are filtered out so we don't suggest duplicates.
  recommendAddOns: publicProcedure
    .input(
      z.object({
        styleId: z.number(),
        cabinetIds: z.array(z.number()).max(500).default([]),
        tier: tierEnum.default("Contractor"),
      })
    )
    .query(async ({ input, ctx }) => {
      const db = await getDb();
      const empty = {
        touchUpKit: [] as RecAddOn[],
        rollOutTrays: [] as RecAddOn[],
        endPanels: [] as RecAddOn[],
        molding: [] as RecAddOn[],
        fillers: [] as RecAddOn[],
      };
      if (!db) return empty;

      const ps = await getPricingSettingsForViewer(ctx.user);
      const cols = {
        id: cabinets.id,
        masterCode: cabinets.masterCode,
        description: cabinets.description,
        category: cabinets.category,
        subCategory: cabinets.subCategory,
        width: cabinets.width,
        height: cabinets.height,
        depth: cabinets.depth,
        // Cost columns — the base the per-tier markup multiplies.
        yourCost: distributorSkus.yourCost,
        contractorPrice: distributorSkus.contractorPrice,
        wholesalePrice: distributorSkus.wholesalePrice,
        adjustedListPrice: distributorSkus.adjustedListPrice,
        listPrice: distributorSkus.listPrice,
        retailPriceBasis: distributors.retailPriceBasis,
        vendorWholesale: distributorSkus.vendorWholesale,
        vendorMarkupPercent: distributors.markupPercent,
      };
      const gate = and(
        eq(cabinets.isActive, true),
        notInConflict(),
        eq(distributorSkus.styleId, input.styleId),
        eq(distributorSkus.isAvailable, true),
        eq(distributorSkus.isPublished, true)
      );

      const runQuery = async (extra: ReturnType<typeof and> | undefined) => {
        const rows = await db
          .select(cols)
          .from(cabinets)
          .innerJoin(distributorSkus, eq(distributorSkus.cabinetId, cabinets.id))
          .innerJoin(distributors, eq(distributors.id, distributorSkus.distributorId))
          .where(extra ? and(gate, extra) : gate)
          .orderBy(cabinets.masterCode);
        return rows;
      };

      // Collapse the (cabinet x distributor) rows to one cheapest-priced entry per
      // cabinet, dropping any cabinet that is already on the order.
      const onOrder = new Set(input.cabinetIds);
      const collapse = (rows: Awaited<ReturnType<typeof runQuery>>): RecAddOn[] => {
        const best = new Map<number, RecAddOn>();
        for (const r of rows) {
          if (onOrder.has(r.id)) continue;
          // Sell price = cost base × per-tier markup (matches the admin tab).
          const unitPrice = sellPriceForTier(r, ps, orderTier(input.tier));
          const existing = best.get(r.id);
          if (
            !existing ||
            (unitPrice !== null && (existing.unitPrice === null || unitPrice < existing.unitPrice))
          ) {
            best.set(r.id, {
              id: r.id,
              masterCode: r.masterCode,
              description: r.description ?? r.masterCode,
              subCategory: r.subCategory ?? null,
              width: r.width != null ? Number(r.width) : null,
              height: r.height != null ? Number(r.height) : null,
              depth: r.depth != null ? Number(r.depth) : null,
              unitPrice,
            });
          }
        }
        return Array.from(best.values()).sort((a, b) => a.masterCode.localeCompare(b.masterCode));
      };

      const [tuk, trays, panels, molding, fillers] = await Promise.all([
        runQuery(eq(cabinets.masterCode, "TUK")).then(collapse),
        // Roll-out shelves/trays: the live catalog uses subCategory "Roll Out Shelf".
        runQuery(eq(cabinets.subCategory, "Roll Out Shelf")).then(collapse),
        runQuery(eq(cabinets.subCategory, "Decorative End Panel")).then(collapse),
        runQuery(eq(cabinets.subCategory, "Trim & Molding")).then(collapse),
        // Fillers/scribe strips: F-* codes OR anything described as a filler.
        runQuery(
          or(
            like(cabinets.masterCode, "F-%"),
            sql`LOWER(${cabinets.description}) LIKE '%filler%'`
          )
        ).then(collapse),
      ]);

      return {
        touchUpKit: tuk,
        rollOutTrays: trays,
        endPanels: panels,
        molding,
        fillers,
      };
    }),

  // ─── Manual / typed code matching ──────────────────────────────────────────
  matchCodes: publicProcedure
    .input(
      z.object({
        items: z
          .array(z.object({ code: z.string().min(1).max(128), qty: z.number().int().min(1).max(999).default(1) }))
          .min(1)
          .max(500),
      })
    )
    .mutation(async ({ input }) => {
      const extracted = await matchPairs(input.items);
      return {
        lines: extracted,
        matchedCount: extracted.filter((l) => l.matched).length,
        unmatchedCount: extracted.filter((l) => !l.matched).length,
      };
    }),

  // ─── Price a set of matched cabinets for a chosen door style ───────────────
  // Door-style-first: a styleId resolves the best available + published price per
  // cabinet across whichever supply lines carry that style. Supplier identity is
  // never returned. Tier selects which price column is used.
  priceLines: publicProcedure
    .input(
      z.object({
        cabinetIds: z.array(z.number()).max(500),
        styleId: z.number(),
        tier: tierEnum.default("Contractor"),
        /** Optional affiliate slug — when provided, the affiliate's markup is
         *  applied on top of the homeowner price so the order builder shows
         *  the same marked-up prices the customer saw on the storefront. */
        affiliateSlug: z.string().optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      // Owner/admin gets the wholesale floor ("My Cost") per line for margin
      // tooling; this column is NEVER returned to anyone else.
      const isAdmin = ctx.user?.role === "admin";
      const db = await getDb();
      if (!db || input.cabinetIds.length === 0) {
        return { prices: [] as { cabinetId: number; unitPrice: number | null; originalUnitPrice: number | null; promoName: string | null; myCost: number | null; freeShipping: boolean }[] };
      }
      const ps = await getPricingSettingsForViewer(ctx.user);
      const rows = await db
        .select({
          cabinetId: distributorSkus.cabinetId,
          skuId: distributorSkus.id,
          distributorId: distributorSkus.distributorId,
          yourCost: distributorSkus.yourCost,
          wholesalePrice: distributorSkus.wholesalePrice,
          contractorPrice: distributorSkus.contractorPrice,
          adjustedListPrice: distributorSkus.adjustedListPrice,
          listPrice: distributorSkus.listPrice,
          retailPriceBasis: distributors.retailPriceBasis,
          vendorWholesale: distributorSkus.vendorWholesale,
          vendorMarkupPercent: distributors.markupPercent,
          category: cabinets.category,
        })
        .from(distributorSkus)
        .innerJoin(distributors, eq(distributors.id, distributorSkus.distributorId))
        .innerJoin(cabinets, eq(cabinets.id, distributorSkus.cabinetId))
        .where(
          and(
            inArray(distributorSkus.cabinetId, input.cabinetIds),
            eq(distributorSkus.styleId, input.styleId),
            eq(distributorSkus.isAvailable, true),
            eq(distributorSkus.isPublished, true)
          )
        );

      // Checkout must use the identical protected cost-plus-markup calculation
      // as the affiliate storefront—not the generic Old Guys Cabinetry homeowner
      // tier plus a second markup. An unknown or disabled affiliate scope gets
      // no price rather than silently falling back to a Old Guys Cabinetry price.
      const requestedAffiliateScope = Boolean(input.affiliateSlug?.trim());
      const affiliatePricing = requestedAffiliateScope
        ? await loadAffiliateStorefrontPricing(input.affiliateSlug)
        : null;

      // Best (lowest) sell price per cabinet for the chosen tier. Affiliate
      // price selection is source cost → protected affiliate cost → that
      // affiliate's global/category/style markup, exactly as catalog and cart.
      const best = new Map<number, number>();
      const promoted = new Map<number, { unitPrice: number; originalUnitPrice: number; promoName: string | null }>();
      const candidates = new Map<number, PricedCandidate[]>();
      // Best (lowest) WHOLESALE floor per cabinet — owner-only "My Cost".
      const bestCost = new Map<number, number>();
      const applyVendorPromo = !affiliatePricing && !requestedAffiliateScope;
      const promos = applyVendorPromo ? await loadActivePromotionRules(db) : [];
      for (const r of rows) {
        if (r.cabinetId == null) continue;
        const sourceCostCents = r.yourCost == null ? null : Math.round(Number(r.yourCost) * 100);
        const price = affiliatePricing && sourceCostCents != null && Number.isFinite(sourceCostCents) && sourceCostCents > 0
          ? affiliateStorefrontSale(affiliatePricing, sourceCostCents, {
              styleId: input.styleId,
              categoryKey: r.category,
              listPriceCents: dollarsToCents(r.listPrice),
            }).retailCents / 100
          : requestedAffiliateScope
            ? null
            : sellPriceForTier(r, ps, orderTier(input.tier));
        if (price !== null && Number.isFinite(price)) {
          if (applyVendorPromo) {
            const current = candidates.get(r.cabinetId) ?? [];
            current.push({
              distributorId: r.distributorId,
              skuId: r.skuId,
              styleId: input.styleId,
              category: r.category,
              basePrice: price,
            });
            candidates.set(r.cabinetId, current);
          } else {
            const cur = best.get(r.cabinetId);
            if (cur === undefined || price < cur) best.set(r.cabinetId, price);
          }
        }
        if (isAdmin) {
          const cost = Number(r.yourCost ?? r.wholesalePrice ?? r.contractorPrice);
          if (Number.isFinite(cost)) {
            const curC = bestCost.get(r.cabinetId);
            if (curC === undefined || cost < curC) bestCost.set(r.cabinetId, cost);
          }
        }
      }
      if (applyVendorPromo) {
        for (const [cabinetId, cabinetCandidates] of Array.from(candidates.entries())) {
          const choice = choosePromotedPrice(cabinetCandidates, promos);
          if (!choice) continue;
          promoted.set(cabinetId, {
            unitPrice: choice.unitPrice,
            originalUnitPrice: choice.originalPrice,
            promoName: choice.promo?.name ?? null,
          });
        }
      }

      let freeShippingRows: Array<{ id: number; freeShipping: unknown }> = [];
      try {
        freeShippingRows = await db
          .select({ id: cabinets.id, freeShipping: cabinets.freeShipping })
          .from(cabinets)
          .where(inArray(cabinets.id, input.cabinetIds));
      } catch (error) {
        if (!(error instanceof CabinetFreeShippingSchemaError) && !isMissingFreeShippingColumn(error)) throw error;
      }
      const freeShippingCabinetIds = new Set(
        freeShippingRows.filter((row) => isCatalogFreeShippingFlag(row.freeShipping)).map((row) => row.id),
      );

      return {
        prices: input.cabinetIds.map((id) => {
          const promo = promoted.get(id);
          const unitPrice = promo?.unitPrice ?? (best.has(id) ? best.get(id)! : null);
          return {
            cabinetId: id,
            unitPrice,
            originalUnitPrice: promo?.promoName ? promo.originalUnitPrice : null,
            promoName: promo?.promoName ?? null,
            // Only the owner/admin ever receives a non-null cost.
            myCost: isAdmin && bestCost.has(id) ? bestCost.get(id)! : null,
            freeShipping: freeShippingCabinetIds.has(id),
          };
        }),
      };
    }),

  // ─── Style options available for a set of cabinets ─────────────────────────
  // Returns door styles that have published+available SKUs for ALL of the given
  // cabinets (so the originator can pick a single style for the whole order).
  stylesForCabinets: publicProcedure
    .input(z.object({ cabinetIds: z.array(z.number()).min(1).max(500) }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return [];
      const rows = await db
        .select({
          styleId: distributorSkus.styleId,
          cabinetId: distributorSkus.cabinetId,
          // Use aliasName (white-label public name) when set; fall back to ourName.
          name: sql<string>`COALESCE(NULLIF(${doorStyles.aliasName}, ''), ${doorStyles.ourName})`,
          doorStyle: doorStyles.doorStyle,
          finish: doorStyles.finish,
          color: doorStyles.color,
        })
        .from(distributorSkus)
        .innerJoin(doorStyles, eq(distributorSkus.styleId, doorStyles.id))
        .where(
          and(
            inArray(distributorSkus.cabinetId, input.cabinetIds),
            eq(distributorSkus.isAvailable, true),
            eq(distributorSkus.isPublished, true),
            eq(doorStyles.isActive, true)
          )
        );

      // Group cabinets covered per style; keep styles that cover everything.
      const wanted = new Set(input.cabinetIds);
      const byStyle = new Map<
        number,
        { name: string; doorStyle: string | null; finish: string | null; color: string | null; covered: Set<number> }
      >();
      for (const r of rows) {
        if (r.cabinetId == null) continue;
        const entry =
          byStyle.get(r.styleId) ??
          { name: r.name, doorStyle: r.doorStyle, finish: r.finish, color: r.color, covered: new Set<number>() };
        entry.covered.add(r.cabinetId);
        byStyle.set(r.styleId, entry);
      }
      const out: {
        styleId: number;
        name: string;
        doorStyle: string | null;
        finish: string | null;
        color: string | null;
        coversAll: boolean;
        coverage: number;
      }[] = [];
      // Dedupe by style name (a style can exist across lines).
      const seenName = new Set<string>();
      Array.from(byStyle.entries())
        .sort((a, b) => b[1].covered.size - a[1].covered.size)
        .forEach(([styleId, e]) => {
          const key = (e.name || String(styleId)).toUpperCase();
          if (seenName.has(key)) return;
          seenName.add(key);
          const coversAll = Array.from(wanted).every((id) => e.covered.has(id));
          out.push({
            styleId,
            name: e.name,
            doorStyle: e.doorStyle,
            finish: e.finish,
            color: e.color,
            coversAll,
            coverage: e.covered.size,
          });
        });
      // Styles covering everything first, then by coverage, then name.
      return out.sort((a, b) => {
        if (a.coversAll !== b.coversAll) return a.coversAll ? -1 : 1;
        if (b.coverage !== a.coverage) return b.coverage - a.coverage;
        return (a.name || "").localeCompare(b.name || "");
      });
    }),

  // ─── Create an order request (draft or submitted) ─────────────────────────
  createRequest: publicProcedure
    .input(
      z.object({
        originatorName: z.string().max(256).optional(),
        originatorEmail: z.string().email().max(320).optional(),
        originatorPhone: z.string().max(32).optional(),
        zip: z.string().max(16).optional(),
        shippingAddressLine1: z.string().max(256).optional(),
        shippingAddressLine2: z.string().max(256).optional(),
        shippingCity: z.string().max(128).optional(),
        shippingState: z.string().max(64).optional(),
        source: z.enum(["ocr", "csv", "design", "manual", "barcode"]).default("manual"),
        styleId: z.number().nullable().optional(),
        styleName: z.string().max(128).nullable().optional(),
        tier: tierEnum.default("Contractor"),
        lineItems: z.array(lineItemInput).min(1, "Add at least one line item"),
        notes: z.string().max(2000).optional(),
	    storeScope: z.string().trim().min(1).max(255).default("owner"),
        referralCode: z.string().max(32).optional(),
        /** Admin-issued checkout coupon. The server re-prices it here. */
        couponCode: z.string().trim().max(64).optional(),
        deliveryMethod: z.enum(["ship", "pickup"]).optional(),
        deliveryLocationType: z.enum(["business", "residential"]).optional(),
        liftgateRequired: z.boolean().optional(),
        freightQuoteToken: z.string().max(4096).optional(),
        hardwareFreightQuoteToken: z.string().max(4096).optional(),
        shippingQuotePath: z.enum(["fixed", "estimate", "manual"]).optional(),
        pendingShippingCategories: z.array(z.string().max(64)).max(20).optional(),
        knownShippingCents: z.number().int().min(0).max(100_000_000).optional(),
        pickupDistributorId: z.number().int().positive().nullable().optional(),
        /** 2-letter US state code for sales tax calculation */
        taxState: z.string().length(2).optional(),
        /** Combined state+local tax rate as a decimal (e.g. 0.07 = 7%) */
        taxRate: z.number().min(0).max(0.25).optional(),
        /** Computed tax amount in dollars */
        taxAmount: z.number().min(0).optional(),
        /** Optional exact saved plan that originated this design order. */
        kitchenDesignId: z.number().int().positive().optional(),
        submit: z.boolean().default(false),
      })
    )
        .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db)
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      if (input.submit && isStagingTestHost(ctx.req.headers.host)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Staging test mode is enabled: order submission is disabled and no order was created.",
        });
      }
      // Server-side tier enforcement: non-admin users always get their assigned pricingTier.
      // Admins may pass any tier (for quoting on behalf of a customer).
      const isAdmin = (ctx as { user?: { role?: string } }).user?.role === "admin";
      const pricing = resolvePricingFor(ctx.user);
      const resolvedTier: "Wholesale" | "Contractor" | "Homeowner" = isAdmin
        ? input.tier
        : pricing.tier === "wholesale"
          ? "Wholesale"
          : pricing.tier === "contractor"
            ? "Contractor"
            : "Homeowner";
      const scopeSlug = input.storeScope.trim().toLowerCase();
      const affiliatePricing = await loadAffiliateStorefrontPricing(scopeSlug);
      if (scopeSlug !== "owner" && !affiliatePricing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "This affiliate store is not available." });
      }
      let normalizedLines: OrderLineItem[] = input.lineItems.map((l) => {
        const unitPrice = l.unitPrice ?? null;
        const linePrice =
          l.linePrice ?? (unitPrice !== null ? Number((unitPrice * l.qty).toFixed(2)) : null);
        const nonCabinet = l.productKind === "surface" || l.productKind === "hardware";
        return {
          cabinetId: l.cabinetId,
          masterCode: l.masterCode,
          rawCode: l.rawCode,
          description: l.description,
          qty: l.qty,
          unitPrice,
          linePrice,
          doorStyle: nonCabinet ? null : (l.doorStyle ?? null),
          styleId: nonCabinet ? null : (l.styleId ?? input.styleId ?? null),
          distributorId: l.distributorId ?? null,
          productKind: l.productKind ?? null,
          category: l.category ?? null,
          pelicanProductId: l.pelicanProductId ?? null,
          vendorProductId: l.vendorProductId ?? null,
          valuePackId: l.valuePackId ?? null,
          valuePackTemplate: l.valuePackTemplate ?? null,
          valuePackRole: l.valuePackRole ?? null,
          tier: l.tier ?? input.tier,
          matched: l.matched,
        };
      });
      // Admin preview: nothing from an offline supplier can be ordered or quoted, by anyone (admins included).
      await assertNoPreviewSuppliers(db, {
        distributorIds: normalizedLines.map((line) => line.distributorId),
        styleIds: [input.styleId, ...normalizedLines.map((line) => line.styleId)],
      });
      const doorStyleById = await loadDoorStyleLabels(db, normalizedLines.map((line) => line.styleId));
      normalizedLines = normalizedLines.map((line) => {
        if (line.productKind === "surface" || line.productKind === "hardware") return line;
        if (line.distributorId != null || line.styleId == null) return line;
        const supplierId = doorStyleById.get(line.styleId)?.distributorId ?? null;
        return supplierId == null ? line : { ...line, distributorId: supplierId };
      });
      if (affiliatePricing) {
        const cabinetLines = normalizedLines.filter((line) => line.productKind !== "surface" && line.productKind !== "hardware");
        const masterCodes = Array.from(new Set(
          cabinetLines.map((line) => line.masterCode?.trim().toUpperCase()).filter((code): code is string => Boolean(code)),
        ));
        const styleIds = Array.from(new Set(
          cabinetLines.map((line) => line.styleId ?? input.styleId ?? null).filter((styleId): styleId is number => typeof styleId === "number"),
        ));
        const saleByLine = new Map<string, number>();
        if (masterCodes.length > 0 && styleIds.length > 0) {
          const rows = await db
            .select({
              masterCode: cabinets.masterCode,
              category: cabinets.category,
              styleId: distributorSkus.styleId,
              yourCost: distributorSkus.yourCost,
              listPrice: distributorSkus.listPrice,
            })
            .from(cabinets)
            .innerJoin(distributorSkus, eq(distributorSkus.cabinetId, cabinets.id))
            .where(and(
              inArray(cabinets.masterCode, masterCodes),
              inArray(distributorSkus.styleId, styleIds),
              eq(distributorSkus.isAvailable, true),
              eq(distributorSkus.isPublished, true),
            ));
          for (const row of rows) {
            const sourceCostCents = row.yourCost == null ? null : Math.round(Number(row.yourCost) * 100);
            if (sourceCostCents == null || !Number.isFinite(sourceCostCents) || sourceCostCents <= 0) continue;
            const saleCents = affiliateStorefrontSale(affiliatePricing, sourceCostCents, {
              styleId: Number(row.styleId),
              categoryKey: row.category,
              listPriceCents: dollarsToCents(row.listPrice),
            }).retailCents;
            saleByLine.set(`${row.masterCode}:${row.styleId}`, saleCents / 100);
          }
        }
        normalizedLines = normalizedLines.map((line) => {
          if (line.productKind === "surface" || line.productKind === "hardware") return line;
          const styleId = line.styleId ?? input.styleId ?? null;
          const key = line.masterCode && styleId != null ? `${line.masterCode.trim().toUpperCase()}:${styleId}` : null;
          const sale = key ? saleByLine.get(key) : null;
          if (sale == null) {
            if (input.submit && line.matched !== false) {
              throw new TRPCError({
                code: "PRECONDITION_FAILED",
                message: `A current source-backed affiliate sale price is unavailable for ${line.masterCode ?? "a cabinet line"}.`,
              });
            }
            return line;
          }
          return { ...line, unitPrice: sale, linePrice: Number((sale * line.qty).toFixed(2)), tier: "Homeowner" };
        });
      }
      const hardwareLines = normalizedLines.filter((line) => line.productKind === "hardware");
      if (hardwareLines.length > 0) {
        const hardwareProductIds = Array.from(new Set(
          hardwareLines.map((line) => line.vendorProductId).filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0),
        ));
        if (hardwareProductIds.length !== hardwareLines.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Every hardware line must carry its exact catalog product identity." });
        }
        const products = await db
          .select({
            id: vendorProducts.id,
            vendorSku: vendorProducts.vendorSku,
            name: vendorProducts.name,
            description: vendorProducts.description,
            category: vendorProducts.category,
            hardwareCollection: vendorProducts.hardwareCollection,
            hardwareProductType: vendorProducts.hardwareProductType,
            hardwareFinish: vendorProducts.hardwareFinish,
            listPrice: vendorProducts.listPrice,
            yourCost: vendorProducts.yourCost,
            affiliateSalePrice: affiliatePricing ? vendorProducts.affiliateSalePrice : sql<string | null>`NULL`,
          })
          .from(vendorProducts)
          .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
          .where(and(
            inArray(vendorProducts.id, hardwareProductIds),
            eq(distributors.code, HARDWARE_LINE_CODE),
            eq(distributors.isActive, true),
            eq(vendorProducts.status, "approved"),
            eq(vendorProducts.isPublished, true),
            eq(vendorProducts.isAvailable, true),
          ));
        const productById = new Map(products.map((product) => [product.id, product]));
        // Same pricing as hardware.quote (lib/storeHardwarePrice), so a fresh
        // hardware quote token always matches the subtotal priced here.
        const hardwareAffiliateBps = await loadHardwareCategoryAffiliateBps(db, affiliatePricing);
        const markupBps = storeHardwareMarkupBps(affiliatePricing);
        const pricingById = new Map<number, { unitPrice: number; unitPriceCents: number; costCents: number }>();
        for (const line of hardwareLines) {
          const product = line.vendorProductId == null ? null : productById.get(line.vendorProductId);
          const costCents = product?.yourCost == null ? null : Math.round(Number(product.yourCost) * 100);
          const unitPrice = !product ? null : storeHardwareUnitPrice(product, affiliatePricing, hardwareAffiliateBps);
          if (!product || unitPrice == null || unitPrice <= 0 || costCents == null || costCents < 0) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: `A current approved Hardware Resources price is unavailable for ${line.masterCode}.` });
          }
          pricingById.set(product.id, {
            unitPrice,
            unitPriceCents: Math.round(unitPrice * 100),
            costCents,
          });
        }

        // A Value Pack is priced by the server from the current catalog price,
        // never from the browser's pack total. The group must prove one knob and
        // one pull from the same collection and finish with the recipe's exact
        // quantities before any per-unit discount is applied.
        const packUnitByLine = new Map<string, number>();
        const packGroups = new Map<string, typeof normalizedLines>();
        for (const line of normalizedLines) {
          if (line.productKind !== "hardware") continue;
          if (!line.valuePackId && line.valuePackTemplate) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "A Value Pack line is missing its pack identity." });
          }
          if (!line.valuePackId) continue;
          const group = packGroups.get(line.valuePackId) ?? [];
          group.push(line);
          packGroups.set(line.valuePackId, group);
        }
        packGroups.forEach((group, packId) => {
          const validation = validateHardwareValuePackGroup(group.map((line) => {
            const product = productById.get(line.vendorProductId!)!;
            return {
              valuePackId: packId,
              valuePackTemplate: line.valuePackTemplate,
              valuePackRole: line.valuePackRole,
              vendorProductId: product.id,
              qty: line.qty,
              collection: product.hardwareCollection,
              finish: product.hardwareFinish,
              productType: product.hardwareProductType,
              regularUnitCents: pricingById.get(product.id)!.unitPriceCents,
            };
          }));
          if (!validation.ok) {
            throw new TRPCError({ code: "BAD_REQUEST", message: `${validation.reason} Remove and re-add the Value Pack from the hardware page.` });
          }
          for (const line of group) {
            const product = productById.get(line.vendorProductId!)!;
            const packUnitCents = hardwareValuePackUnitPriceCents(
              pricingById.get(product.id)!.unitPriceCents,
              validation.template.discountBps,
            );
            if (packUnitCents == null) {
              throw new TRPCError({ code: "PRECONDITION_FAILED", message: `A Value Pack price is unavailable for ${line.masterCode}.` });
            }
            packUnitByLine.set(`${packId}:${product.id}`, packUnitCents);
          }
        });

        normalizedLines = normalizedLines.map((line) => {
          if (line.productKind !== "hardware") return line;
          const product = line.vendorProductId == null ? null : productById.get(line.vendorProductId);
          const pricing = product ? pricingById.get(product.id) : null;
          if (!product || !pricing) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: `A current approved Hardware Resources price is unavailable for ${line.masterCode}.` });
          }
          const packUnitCents = line.valuePackId
            ? packUnitByLine.get(`${line.valuePackId}:${product.id}`)
            : null;
          if (line.valuePackId && packUnitCents == null) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: `A Value Pack price is unavailable for ${line.masterCode}.` });
          }
          const unitPrice = packUnitCents == null ? pricing.unitPrice : packUnitCents / 100;
          return {
            ...line,
            masterCode: product.vendorSku,
            description: `${product.description?.trim() || product.name}${line.valuePackId ? " — Value Pack" : ""}`,
            unitPrice,
            linePrice: storeHardwareLinePrice(unitPrice, line.qty),
            distributorId: null,
            styleId: null,
            doorStyle: null,
            hardwareUnitCostCents: pricing.costCents,
            hardwareMarkupBps: markupBps,
            tier: "Homeowner",
            matched: true,
          };
        });
      }
      if (affiliatePricing) {
        const surfaceLines = normalizedLines.filter((line) => line.productKind === "surface");
        if (surfaceLines.length > 0) {
          if (surfaceLines.some((line) => typeof line.pelicanProductId !== "number" || !Number.isInteger(line.pelicanProductId) || line.pelicanProductId <= 0)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Every Pelican line must carry its exact catalog product identity." });
          }
          const pelicanIds = Array.from(new Set(surfaceLines.map((line) => line.pelicanProductId!)));
          const [products, markupRows] = await Promise.all([
            db.select({
              id: pelicanProducts.id,
              category: pelicanProducts.category,
              listPrice: pelicanProducts.listPrice,
              yourCost: pelicanProducts.yourCost,
              retailPrice: pelicanProducts.retailPrice,
              isActive: pelicanProducts.isActive,
              showInCatalog: pelicanProducts.showInCatalog,
              showInDesigner: pelicanProducts.showInDesigner,
              affiliateSalePrice: pelicanProducts.affiliateSalePrice,
            }).from(pelicanProducts).where(inArray(pelicanProducts.id, pelicanIds)),
            db.select({
              category: pelicanCategoryMarkups.category,
              markupBps: pelicanCategoryMarkups.markupBps,
              affiliateMarkupBps: pelicanCategoryMarkups.affiliateMarkupBps,
            }).from(pelicanCategoryMarkups),
          ]);
          const productById = new Map(products.map((product) => [product.id, product]));
          const retailMarkupByCategory: Record<string, number> = {};
          const pelicanAffiliateBps = new Map<string, number>();
          for (const row of markupRows) {
            retailMarkupByCategory[row.category] = row.markupBps;
            if (row.affiliateMarkupBps != null) pelicanAffiliateBps.set(row.category, row.affiliateMarkupBps);
          }
          normalizedLines = normalizedLines.map((line) => {
            if (line.productKind !== "surface") return line;
            const product = line.pelicanProductId == null ? null : productById.get(line.pelicanProductId);
            const unitPrice = product && pelicanRecordIsOrderable(product)
              ? affiliatePelicanUnitPrice(product, retailMarkupByCategory, pelicanAffiliateBps.get(product.category) ?? null)
              : null;
            if (!product || unitPrice == null || unitPrice <= 0) {
              throw new TRPCError({
                code: "PRECONDITION_FAILED",
                message: `A current approved Pelican price is unavailable for ${line.masterCode ?? "a surface line"}.`,
              });
            }
            return {
              ...line,
              pelicanProductId: product.id,
              unitPrice,
              linePrice: Number((unitPrice * line.qty).toFixed(2)),
              tier: "Homeowner",
              matched: true,
            };
          });
        }
      }
      // Vendor promotions are an additional discount on the Old Guys Cabinetry sell
      // price. Affiliate storefront prices stay on their protected markup path.
      if (!affiliatePricing) {
        const promoCabinetIds = Array.from(new Set(normalizedLines
          .map((line) => line.productKind === "hardware" || line.productKind === "surface" ? null : line.cabinetId)
          .filter((id): id is number => typeof id === "number" && id > 0)));
        const promoStyleIds = Array.from(new Set(normalizedLines
          .map((line) => line.styleId ?? input.styleId ?? null)
          .filter((id): id is number => typeof id === "number" && id > 0)));
        if (promoCabinetIds.length > 0 && promoStyleIds.length > 0) {
          const contractorCost = ctx.user?.role === "contractor" && resolvedTier === "Contractor"
            ? await affiliateContractorCostContextForContractorUser(ctx.user.id)
            : null;
          const [promoRules, promoRows, siteSettings] = await Promise.all([
            loadActivePromotionRules(db),
            loadPublishedCabinetPriceRows(db, promoCabinetIds, promoStyleIds),
            getPricingSettings(),
          ]);
          // A saved markup prices cabinet lines over the submitting store's
          // affiliate cost. No markup row leaves the site contractor tier.
          const promoSettings = contractorCost
            ? { ...siteSettings, affiliateContractorCost: contractorCost }
            : siteSettings;
          if (contractorCost != null) {
            normalizedLines = normalizedLines.map((line) => withAffiliateContractorUnitPrice(line, promoRows, promoSettings));
          }
          normalizedLines = normalizedLines.map((line) => priceLineWithPromotion(
            line,
            promoRows,
            promoRules,
            promoSettings,
            orderTier(resolvedTier),
            input.styleId ?? null,
          ));
        }
      }
      // Cart intentionally retains every placed Designer cabinet, including a
      // rare line whose source-price refresh has not settled yet. Preserve that
      // line for review, but never persist an unpriced order, CRM record,
      // freight quote, or payment at final submission.
      if (input.submit) {
        const pendingPriceCodes = normalizedLines
          .filter((line) => line.unitPrice == null || !Number.isFinite(line.unitPrice) || line.unitPrice <= 0)
          .map((line) => line.masterCode?.trim() || "a cabinet line");
        if (pendingPriceCodes.length > 0) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `A current source-backed price is required before submission: ${Array.from(new Set(pendingPriceCodes)).join(", ")}.`,
          });
        }
      }
      const hasOnlyTemporaryFreeShippingItems = isTemporaryOneDollarFreeShippingOrder(normalizedLines);

      // Supplier lock: one supplier per submitted order. Colors and door styles
      // from that supplier stay together. Drafts may still be mid-review.
      if (input.submit) {
        const lock = validateFamilyLock(normalizedLines.map((l) => ({
          styleId: l.styleId,
          distributorId: l.distributorId,
          productKind: l.productKind,
          masterCode: l.masterCode,
        })));
        if (!lock.ok) {
          throw new TRPCError({ code: "BAD_REQUEST", message: lock.reason });
        }
      }

      const total = normalizedLines.reduce(
        (sum, l) => sum + (l.linePrice ?? 0),
        0
      );
      // The browser may display an estimate while the customer is choosing a
      // state, but an order stores its rate and amount from the shared server
      // tax table. This is the amount later sent to Stripe. Tax is calculated
      // after any coupon below, on discounted merchandise only.
      const taxState = input.taxState?.trim().toUpperCase() || null;
      if (taxState && !calcSalesTax(0, taxState)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Select a valid two-letter US state for sales tax." });
      }
      const itemCount = normalizedLines.reduce((sum, l) => sum + l.qty, 0);
      const deliveryMethod = input.deliveryMethod ?? "ship";
      const deliveryLocationType = input.deliveryLocationType ?? "business";
      const liftgateRequired = input.liftgateRequired === true;
      const deliveryAddress = deliveryMethod === "ship"
        ? normalizeFreightQuoteDeliveryAddress({
          line1: input.shippingAddressLine1 ?? "",
          line2: input.shippingAddressLine2 ?? null,
          city: input.shippingCity ?? "",
          state: input.shippingState ?? "",
          zip: input.zip ?? "",
        })
        : null;
      if (deliveryMethod === "ship" && input.submit && !deliveryAddress) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a complete delivery address before submitting a shipping order." });
      }
      const expectedAddressHash = deliveryAddress ? freightQuoteDestinationAddressHash(deliveryAddress) : null;
      let freightQuoteCents = 0;
      let freightQuoteVerified = false;
      let shippingCarrier: string | null = null;
      let shippingService: string | null = null;
      const hardwareOrderLines = normalizedLines.filter((line) => line.productKind === "hardware");
      const nonHardwareOrderLines = normalizedLines.filter((line) => line.productKind !== "hardware");
      const hardwareMerchandiseCents = storeHardwareSubtotalCents(hardwareOrderLines.map((line) => line.linePrice ?? 0));
      const catalogFreeShippingIndex = deliveryMethod === "ship"
        ? await loadCatalogFreeShippingIndex(db, nonHardwareOrderLines)
        : { cabinetIds: new Set<number>(), masterCodes: new Set<string>() };
      const quotedMerchandiseLines = nonHardwareOrderLines.filter(
        (line) => !isCatalogFreeShippingIdentity(line, catalogFreeShippingIndex),
      );
      const shippingDestination = {
        state: deliveryAddress?.state ?? input.shippingState ?? input.taxState ?? "",
        zip: deliveryAddress?.zip ?? input.zip ?? "",
      };
      const toShippingItem = (line: { productKind?: string | null; category?: string | null; description?: string | null; qty: number }): ShippingItemInput => ({
        productKind: line.productKind ?? null,
        category: line.category ?? null,
        name: line.description,
        qty: line.qty,
      });
      const ruleQuote = quoteShippingByRules(input.lineItems.map(toShippingItem), shippingDestination);
      const carrierMerchandiseLines = quotedMerchandiseLines.filter((line) => (
        itemUsesExistingCarrierQuote(toShippingItem({
          productKind: line.productKind,
          category: (line as { category?: string | null }).category,
          description: line.description,
          qty: line.qty,
        }), shippingDestination)
      ));
      const linesThatNeedACarrierQuote = carrierMerchandiseLines.filter(
        (line) => !isTemporaryOneDollarCheckoutTestItem(line),
      );
      const quotedMerchandiseCents = Math.max(0, Math.round(
        carrierMerchandiseLines.reduce((sum, line) => sum + (line.linePrice ?? 0), 0) * 100,
      ));
      if (deliveryMethod === "ship" && linesThatNeedACarrierQuote.length > 0 && input.freightQuoteToken) {
        let quote;
        try {
          quote = verifyFreightQuoteToken(input.freightQuoteToken);
        } catch (error) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: error instanceof Error ? error.message : "Freight quote is invalid.",
          });
        }
        const expectedItemsHash = freightItemsHash(freightQuoteItemsForOrder(carrierMerchandiseLines));
        const quoteMatchesOrder =
          quote.quoteKind !== "hardware" &&
          quote.destinationAddressHash === expectedAddressHash &&
          quote.merchandiseSubtotalCents === quotedMerchandiseCents &&
          quote.residential === (deliveryLocationType === "residential") &&
          quote.liftgate === liftgateRequired &&
          quote.itemsHash === expectedItemsHash;
        if (!quoteMatchesOrder) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "The shipping quote no longer matches this order. Request a new quote.",
          });
        }
        freightQuoteCents = quote.totalCents;
        freightQuoteVerified = true;
        shippingCarrier = joinUniqueLabels(shippingCarrier, quote.carrier);
        shippingService = joinUniqueLabels(shippingService, quote.service);
      } else if (deliveryMethod === "ship" && nonHardwareOrderLines.length > 0 && hasOnlyTemporaryFreeShippingItems) {
        // This is a deliberately narrow real-payment smoke-test SKU. Its zero
        // freight is server-authorized; every ordinary shipping order still
        // requires a signed current carrier quote below.
        freightQuoteVerified = true;
      } else if (deliveryMethod === "ship" && nonHardwareOrderLines.length > 0 && linesThatNeedACarrierQuote.length === 0) {
        // Free-shipping catalog items are read from cabinets.freeShipping. A
        // client cannot grant itself $0 freight by sending a flag. Orders that
        // still contain a quoted cabinet or surface keep the carrier-quote
        // requirement above, with those free-shipping lines removed from the
        // signed item list and from the merchandise the quote is matched to.
        freightQuoteCents = 0;
        freightQuoteVerified = true;
      } else if (deliveryMethod === "ship" && nonHardwareOrderLines.length > 0 && input.submit) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Request a current shipping quote before submitting this order.",
        });
      }
      const hasVerifiedKitchenFreight = freightQuoteVerified
        && !hasOnlyTemporaryFreeShippingItems
        && nonHardwareOrderLines.some((line) => (
          line.productKind == null
          && line.cabinetId != null
          && line.distributorId != null
        ));
      if (deliveryMethod === "ship" && hardwareOrderLines.length > 0) {
        if (!input.hardwareFreightQuoteToken) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Request the current consolidated Hardware Resources shipping quote before submitting this order." });
        }
        let hardwareQuote;
        try {
          hardwareQuote = verifyFreightQuoteToken(input.hardwareFreightQuoteToken);
        } catch (error) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: error instanceof Error ? error.message : "Hardware shipping quote is invalid.",
          });
        }
        const expectedItemsHash = freightItemsHash(freightQuoteItemsForOrder(hardwareOrderLines));
        const [hardwareLine] = await db
          .select({ id: distributors.id, warehouseZips: distributors.warehouseZips })
          .from(distributors)
          .where(eq(distributors.code, HARDWARE_LINE_CODE))
          .limit(1);
        const closedHardwareZips = hardwareLine
          ? (await closedWarehouseZipsByDistributor(db, [hardwareLine.id])).get(hardwareLine.id) ?? new Set<string>()
          : new Set<string>();
        const openHardwareZips = filterOpenOriginZips(hardwareLine?.warehouseZips, closedHardwareZips);
        const [currentHardwareProfile] = hardwareLine
          ? await db.select().from(hardwareShippingProfiles).where(eq(hardwareShippingProfiles.distributorId, hardwareLine.id)).limit(1)
          : [];
        const isPolicyFreeHardwareQuote = hardwareQuote.quoteKind === "hardware"
          && hardwareQuote.hardwareShippingMode === "policy_free"
          && hardwareQuote.totalCents === 0;
        const isBundledFreeHardwareQuote = hardwareQuote.quoteKind === "hardware"
          && hardwareQuote.hardwareShippingMode === "bundled_free";
        const isStandaloneHardwareQuote = hardwareQuote.quoteKind === "hardware"
          && hardwareQuote.hardwareShippingMode === "standalone_profile";
        const quoteMatchesOrder =
          hardwareQuote.destinationAddressHash === expectedAddressHash
          && hardwareQuote.merchandiseSubtotalCents === hardwareMerchandiseCents
          && hardwareQuote.residential === false
          && hardwareQuote.liftgate === false
          && hardwareQuote.itemsHash === expectedItemsHash
          && (
            isPolicyFreeHardwareQuote
            || (isBundledFreeHardwareQuote && hasVerifiedKitchenFreight && hardwareQuote.totalCents === 0)
            || (
              isStandaloneHardwareQuote
              && hardwareProfileIsComplete(currentHardwareProfile ?? null)
              && hardwareQuote.profileRevision === (currentHardwareProfile?.profileRevision ?? -1)
            )
          )
          && (isPolicyFreeHardwareQuote || hardwareQuote.originZip === hardwareVendorOriginZip(openHardwareZips));
        if (!quoteMatchesOrder) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The Hardware Resources shipping quote no longer matches this order. Request a new quote." });
        }
        freightQuoteCents += isPolicyFreeHardwareQuote ? 0 : hardwareQuote.totalCents;
        freightQuoteVerified = true;
        shippingCarrier = joinUniqueLabels(shippingCarrier, hardwareQuote.carrier);
        shippingService = joinUniqueLabels(shippingService, hardwareQuote.service);
      }
      if (deliveryMethod === "ship") {
        freightQuoteCents += ruleQuote.knownRuleShippingCents;
        if (ruleQuote.knownRuleShippingCents > 0 && linesThatNeedACarrierQuote.length === 0) {
          freightQuoteVerified = true;
        }
      }
      const shippingQuoteStatus = resolveShippingQuoteStatus({
        path: input.shippingQuotePath,
        hasPendingEstimate: ruleQuote.hasPendingEstimate,
        manualQuoteRequested: input.shippingQuotePath === "manual",
      });
      // Affiliate attribution: if a referral code was supplied, resolve the
      // active affiliate it belongs to and tag this request.
      let affiliateId: number | null = null;
      let referralCode: string | null = null;
	  if (scopeSlug !== "owner") {
	    const [scopeAffiliate] = await db
	      .select({ id: affiliates.id, status: affiliates.status, referralCode: affiliates.referralCode })
	      .from(affiliates)
	      .where(eq(affiliates.slug, scopeSlug))
	      .limit(1);
	    if (!scopeAffiliate || scopeAffiliate.status !== "active") {
	      throw new TRPCError({ code: "NOT_FOUND", message: "This affiliate store is not available." });
	    }
	    affiliateId = scopeAffiliate.id;
	    referralCode = scopeAffiliate.referralCode;
	  }
      const code = normalizeReferralCode(input.referralCode ?? "");
      if (code && ctx.user?.role !== "contractor") {
        const affRows = await db
          .select({ id: affiliates.id, status: affiliates.status, referralCode: affiliates.referralCode })
          .from(affiliates)
          .where(eq(affiliates.referralCode, code))
          .limit(1);
        const aff = affRows[0];
        if (aff && aff.status === "active") {
	      if (affiliateId != null && affiliateId !== aff.id) {
	        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The referral does not match the active store." });
	      }
          affiliateId = aff.id;
          referralCode = aff.referralCode;
        }
      }
	  const expectedDesignAffiliateId = scopeSlug === "owner" ? null : affiliateId;
	  if (input.kitchenDesignId && affiliateId !== expectedDesignAffiliateId) {
	    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "This saved plan and referral belong to different stores." });
	  }
	  const kitchenDesignId = await resolveAuthorizedKitchenDesignId(db, ctx.user, input.kitchenDesignId, expectedDesignAffiliateId);

      // A contractor belongs to the store that approved them. A house checkout
      // is attributed to that store; a different store's checkout is refused.
      if (ctx.user?.role === "contractor") {
        const approving = await approvingAffiliateForContractor(db, ctx.user.id);
        const decision = contractorOrderStoreDecision({ scopeSlug, affiliateId, approving });
        if (decision && "blocked" in decision) {
          throw new TRPCError({ code: "FORBIDDEN", message: decision.blocked });
        }
        if (decision && "store" in decision) {
          affiliateId = decision.store.affiliateId;
          referralCode = decision.store.referralCode;
        }
      }

      // Coupons discount merchandise only, after every line price and freight
      // quote has been resolved. The code is judged against the server-priced
      // subtotal and the store the order actually belongs to, never against a
      // browser-supplied amount or discount.
      const requestedCouponCode = normalizeCouponCode(input.couponCode);
      let appliedCoupon: CouponRule | null = null;
      let couponDiscountCents = 0;
      if (requestedCouponCode) {
        const [couponRow] = await db
          .select()
          .from(coupons)
          .where(eq(coupons.code, requestedCouponCode))
          .limit(1);
        const couponCheck = evaluateCoupon(couponRow ? {
          id: couponRow.id,
          code: couponRow.code,
          label: couponRow.label,
          discountType: couponRow.discountType,
          discountBps: couponRow.discountBps,
          discountCents: couponRow.discountCents,
          minSubtotalCents: couponRow.minSubtotalCents,
          maxUses: couponRow.maxUses,
          timesUsed: couponRow.timesUsed,
          startsAt: couponRow.startsAt,
          endsAt: couponRow.endsAt,
          active: couponRow.active,
          affiliateId: couponRow.affiliateId,
        } : null, {
          subtotalCents: Math.round(total * 100),
          affiliateId,
        });
        if (!couponCheck.ok) {
          throw new TRPCError({ code: "BAD_REQUEST", message: couponCheck.message });
        }
        appliedCoupon = couponCheck.coupon;
        couponDiscountCents = couponCheck.amountOffCents;
      }
      // The 90-day Auto Design credit ($9.99, once per verified phone) comes off
      // the first submitted kitchen order, after any coupon.
      let autoDesignCredit: AutoDesignCredit | null = null;
      if (input.submit && ctx.user && normalizedLines.some((line) => !line.productKind)) {
        autoDesignCredit = await findAutoDesignCredit(db, ctx.user.id, Math.round(total * 100) - couponDiscountCents);
      }
      const orderDiscountCents = couponDiscountCents + (autoDesignCredit?.creditCents ?? 0);
      const discountedMerchandise = Math.max(0, total - orderDiscountCents / 100);
      const calculatedTax = taxState ? calcSalesTax(discountedMerchandise, taxState) : null;
      if (taxState && !calculatedTax) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Select a valid two-letter US state for sales tax." });
      }
      const netMerchandise = Number(discountedMerchandise.toFixed(2));

      // Resolve each stored display name from the affiliate's own branding
      // records. This protects white-label order records from stale or direct
      // requests carrying a central catalog name.
      const affiliateStyleAliases = new Map<number, string>();
      if (affiliateId) {
        const styleIds = Array.from(
          new Set(
            [input.styleId, ...normalizedLines.map((line) => line.styleId)]
              .filter((styleId): styleId is number => typeof styleId === "number")
          )
        );
        if (styleIds.length > 0) {
          const aliases = await db
            .select({ styleId: affiliateStyleBranding.styleId, brandName: affiliateStyleBranding.brandName })
            .from(affiliateStyleBranding)
            .where(
              and(
                eq(affiliateStyleBranding.affiliateId, affiliateId),
                inArray(affiliateStyleBranding.styleId, styleIds)
              )
            );
          for (const alias of aliases) {
            const name = alias.brandName?.trim();
            if (name) affiliateStyleAliases.set(alias.styleId, name);
          }
        }
      }
      const orderAliasPersistence = buildAffiliateOrderPersistence({
        styleId: input.styleId,
        submittedStyleName: input.styleName,
        lines: normalizedLines,
        aliases: affiliateStyleAliases,
      });
      const resolvedLines = orderAliasPersistence.lineItems.map((line) => {
        if (line.productKind === "surface" || line.productKind === "hardware") {
          return { ...line, styleId: null, doorStyle: null };
        }
        const style = line.styleId == null ? undefined : doorStyleById.get(line.styleId);
        if (!style) return line;
        return {
          ...line,
          doorStyle: composeDoorStyleLabel(style, line.styleId == null ? null : affiliateStyleAliases.get(line.styleId) ?? null),
        };
      });
      const cabinetStyleIds = Array.from(new Set(
        resolvedLines
          .filter((line) => line.productKind !== "surface" && line.productKind !== "hardware")
          .map((line) => line.styleId)
          .filter((styleId): styleId is number => typeof styleId === "number" && styleId > 0),
      ));
      const persistedStyleId = cabinetStyleIds.length === 1 ? cabinetStyleIds[0] : null;
      const persistedStyleName = cabinetStyleIds.length === 0
        ? null
        : cabinetStyleIds.length === 1
          ? orderAliasPersistence.styleName
          : orderStyleSummary(cabinetStyleIds.map((styleId) => resolvedLines.find((line) => line.styleId === styleId)?.doorStyle));
      const resolvedOrderStyleName = persistedStyleName;

      if (input.submit && affiliateId) {
        const targetStyleIds = new Set<number>();
        if (input.styleId) targetStyleIds.add(input.styleId);
        for (const l of resolvedLines) {
          if (l.styleId) targetStyleIds.add(l.styleId);
        }
        if (targetStyleIds.size > 0) {
          const disabledRows = await db
            .select({ styleId: affiliateStyleBranding.styleId })
            .from(affiliateStyleBranding)
            .where(
              and(
                eq(affiliateStyleBranding.affiliateId, affiliateId),
                eq(affiliateStyleBranding.isEnabled, false),
                inArray(affiliateStyleBranding.styleId, Array.from(targetStyleIds))
              )
            );
          if (disabledRows.length > 0) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "One or more cabinet lines in your order are currently disabled by this affiliate store.",
            });
          }
        }
      }

      const sampleClaim = normalizedLines.some((line) => lineClaimsSample(line));
      if (sampleClaim) {
        const affiliateAccess = ctx.user ? await resolveAffiliateAccess(db, ctx.user) : null;
        if (!canPlaceSampleOrder({
          role: ctx.user?.role ?? null,
          affiliateId: affiliateAccess?.affiliateId ?? null,
          isAffiliateMember: Boolean(affiliateAccess),
        })) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Sample and sample kit orders are placed from the admin or affiliate back office.",
          });
        }
      }

      const persistedLines = await withDistributorCostSnapshots(db, resolvedLines);
      const requestNumber = makeRequestNumber();
      const accessToken = generateOrderAccessToken();
      // The order and its coupon usage claim commit together. A code at its
      // limit cannot take the discount, and a failed insert cannot burn a use.
      const insertId = await db.transaction(async (tx) => {
        const result = await tx.insert(orderRequests).values({
          orderKind: sampleClaim ? "sample" : "standard",
          userId: ctx.user?.id ?? null,
          accessToken,
          kitchenDesignId,
          requestNumber,
          originatorName: input.originatorName ?? ctx.user?.name ?? null,
          originatorEmail: input.originatorEmail ?? ctx.user?.email ?? null,
          originatorPhone: input.originatorPhone ?? null,
          zip: input.zip ?? null,
          shippingAddressLine1: input.shippingAddressLine1 ?? null,
          shippingAddressLine2: input.shippingAddressLine2 ?? null,
          shippingCity: input.shippingCity ?? null,
          shippingState: input.shippingState ?? null,
          source: input.source,
          status: input.submit ? "submitted" : "draft",
          styleId: persistedStyleId,
          styleName: resolvedOrderStyleName,
          tier: resolvedTier,
          lineItems: persistedLines,
          itemCount,
          totalAmount: total > 0 ? total.toFixed(2) : null,
          notes: input.notes ?? null,
          affiliateId,
          referralCode,
          deliveryMethod,
          deliveryLocationType,
          liftgateRequired: deliveryMethod === "ship" && liftgateRequired,
          freightQuoteCents,
          freightQuoteVerified,
          shippingQuoteStatus,
          shippingEstimateRequestedAt: shippingQuoteStatus === "awaiting_shipping_estimate" ? new Date() : null,
          manualShippingQuoteRequestedAt: shippingQuoteStatus === "awaiting_manual_shipping_quote" ? new Date() : null,
          pendingShippingCategories: (input.pendingShippingCategories ?? ruleQuote.categories.filter((row) => row.pendingLabel).map((row) => row.category)).join(",") || null,
          pickupDistributorId: deliveryMethod === "pickup" ? input.pickupDistributorId ?? null : null,
          taxState,
          taxRate: calculatedTax ? String(calculatedTax.taxRate) : null,
          taxAmount: calculatedTax ? String(calculatedTax.taxAmount.toFixed(2)) : null,
        });
        const id = (result as unknown as [{ insertId: number }])[0].insertId;
        if (appliedCoupon && input.submit) {
          const claim = await tx
            .update(coupons)
            .set({ timesUsed: sql`${coupons.timesUsed} + 1` })
            .where(and(
              eq(coupons.id, appliedCoupon.id),
              or(isNull(coupons.maxUses), sql`${coupons.timesUsed} < ${coupons.maxUses}`),
            ));
          if (affectedRowsOf(claim) === 0) {
            throw new TRPCError({ code: "CONFLICT", message: "That coupon has reached its usage limit." });
          }
        }
        if (autoDesignCredit && ctx.user) await claimAutoDesignCredit(tx, autoDesignCredit, ctx.user.id, id);
        return id;
      });
      await persistOrderCostSnapshot(db, insertId, persistedLines, {
        carrier: shippingCarrier,
        service: shippingService,
        discountAmount: orderDiscountCents > 0 ? (orderDiscountCents / 100).toFixed(2) : null,
        couponCode: appliedCoupon?.code ?? null,
      });

      // Cart reminders: a signed-in shopper who submits an order is never
      // reminded about that store's saved cart. Fire-and-forget; never throws.
      if (input.submit && ctx.user) void recordCartReminderOrder(db, ctx.user.id, affiliateId);

      // Countertop orders land in Countertop Quotes with both plans attached:
      // the ordered surface lines (countertop plan) and the saved 3D layout
      // (designer plan). Idempotent on the order request id, so a retry or a
      // backfill run cannot queue the same order twice.
      if (input.submit) {
        try {
          await ensureCountertopQuoteForOrder(db, {
            orderRequestId: insertId,
            requestNumber,
            userId: ctx.user?.id ?? null,
            affiliateId,
            contactName: input.originatorName ?? ctx.user?.name ?? null,
            contactEmail: input.originatorEmail ?? ctx.user?.email ?? null,
            contactPhone: input.originatorPhone ?? null,
            zip: shippingDestination.zip || input.zip || null,
            lines: persistedLines,
            notes: input.notes ?? null,
            kitchenDesignId,
          });
        } catch (error) {
          // A countertop quote is additional bookkeeping, never a reason to lose
          // a placed order. The log line names the order for a one-click backfill.
          console.error(`[CountertopQuote] order ${requestNumber} was saved, but its countertop quote could not be created: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      // Countertop billing by delivery state: a ticked state bills the
      // countertop with the order; every other state keeps it pending until the
      // price is confirmed. The decision is stored so the order record, the
      // payment and the team receipt all read the same thing.
      const countertopAmounts = countertopAmountsForOrder({
        lineItems: persistedLines,
        totalAmount: total,
        discountCents: orderDiscountCents,
        taxAmount: calculatedTax?.taxAmount ?? null,
        taxState,
        deliveryMethod,
        shippingState: shippingDestination.state,
        zip: shippingDestination.zip,
      });
      if (countertopAmounts) {
        const countertopState = normalizeCountertopStateCode(shippingDestination.state);
        const billWithOrder = await stateBillsCountertopWithOrder(db, countertopState);
        await recordOrderCountertopBilling(db, {
          orderRequestId: insertId,
          status: billWithOrder ? "billed" : "pending",
          stateCode: countertopState,
          amounts: countertopAmounts,
        });
      }

      // Submitted orders must appear in the owning CRM even when the optional
      // outbound webhook is disabled or unavailable. The order id check makes
      // this safe if a retry reaches this block more than once.
      if (input.submit) {
        const ensuredDeal = await ensureAffiliatePipelineDeal(db, {
          affiliateId,
          match: "order",
          orderRequestId: insertId,
          ownerUserId: ctx.user?.id ?? null,
          title: `Order ${requestNumber}${input.originatorName ? ` — ${input.originatorName}` : ""}`,
          stage: "qualified",
          contactName: input.originatorName ?? ctx.user?.name ?? null,
          contactEmail: input.originatorEmail ?? ctx.user?.email ?? null,
          contactPhone: input.originatorPhone ?? null,
          location: ([
            input.shippingAddressLine1,
            input.shippingAddressLine2,
            input.shippingCity,
            input.shippingState,
            input.zip,
          ].filter(Boolean).join(", ") || input.zip) || null,
          estimatedValue: netMerchandise > 0 ? netMerchandise.toFixed(2) : null,
          source: "order_request",
          referralCode,
        });
        if (ensuredDeal.created) {
          // An order placed without an explicit design id must still carry the
          // customer's design: fall back to the submitter's newest saved design in
          // the same store scope.
          let designIdForDeal = kitchenDesignId;
          if (designIdForDeal == null && ctx.user?.id != null) {
            const [latest] = await db
              .select({ id: kitchenDesigns.id })
              .from(kitchenDesigns)
              .where(and(
                eq(kitchenDesigns.userId, ctx.user.id),
                affiliateId == null ? isNull(kitchenDesigns.affiliateId) : eq(kitchenDesigns.affiliateId, affiliateId),
              ))
              .orderBy(desc(kitchenDesigns.updatedAt))
              .limit(1);
            designIdForDeal = latest?.id ?? null;
          }
          if (designIdForDeal != null) {
            const [savedDesign] = await db
              .select({ id: kitchenDesigns.id, name: kitchenDesigns.name })
              .from(kitchenDesigns)
              .where(eq(kitchenDesigns.id, designIdForDeal))
              .limit(1);
            if (savedDesign) {
              await db.insert(crmDealDesigns).values({
                dealId: ensuredDeal.id,
                designId: savedDesign.id,
                designName: savedDesign.name,
                linkedByUserId: ctx.user?.id ?? null,
              });
              await stampCrmDealsFromLinkedDesigns(db, [ensuredDeal.id]);
            }
          }
        }
      }

      // Push a CRM event only for SUBMITTED orders (drafts are still in-progress).
      // Best-effort + tagged with the referring affiliate/dealer (NULL = house).
      if (input.submit) {
        void emitCrmEvent({
          event: "order_submitted",
          affiliateId,
          referralCode,
          contact: {
            userId: ctx.user?.id ?? null,
            name: input.originatorName ?? ctx.user?.name ?? null,
            email: input.originatorEmail ?? ctx.user?.email ?? null,
            phone: input.originatorPhone ?? null,
          },
          data: {
            orderId: insertId,
            requestNumber,
            source: input.source,
            kitchenDesignId,
            tier: input.tier,
            styleName: persistedStyleName,
            itemCount,
            totalAmount: netMerchandise > 0 ? Number(netMerchandise.toFixed(2)) : null,
            deliveryMethod: input.deliveryMethod ?? "ship",
          },
          link: `/admin/orders/${insertId}`,
        });
      }
      if (input.submit) {
        try {
          await onOrderPlaced(insertId);
        } catch (error) {
          console.error(`[OrderEmail] Submitted order ${insertId} was saved, but the distributor email step failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        // Florida slab orders: email the supplier's slab quote contact
        // (PELICAN_QUOTE_EMAIL) the customer details and the $50/slab quote.
        // Fire-and-forget; a mail failure is logged and never fails the order.
        queuePelicanSlabQuoteEmails({
          orderRequestId: insertId,
          requestNumber,
          submittedAt: new Date(),
          deliveryMethod,
          deliveryLocationType,
          liftgateRequired: deliveryMethod === "ship" && liftgateRequired,
          customer: {
            name: input.originatorName ?? ctx.user?.name ?? null,
            email: input.originatorEmail ?? ctx.user?.email ?? null,
            phone: input.originatorPhone ?? null,
          },
          address: {
            line1: deliveryAddress?.line1 ?? input.shippingAddressLine1 ?? null,
            line2: deliveryAddress?.line2 ?? input.shippingAddressLine2 ?? null,
            city: deliveryAddress?.city ?? input.shippingCity ?? null,
            state: shippingDestination.state || null,
            zip: shippingDestination.zip || null,
          },
          notes: input.notes ?? null,
          lines: resolvedLines,
        });
      }
      return { id: insertId, requestNumber, freightCents: freightQuoteCents, accessToken };
    }),

  // ─── Originator confirmation ───────────────────────────────────────────────
  // The originator (or affiliate) confirms a submitted request. This is the
  // "must be confirmed by the order originator" step.
  confirm: publicProcedure
    .input(z.object({
      id: z.number().int().positive(),
      stripeSessionId: z.string().min(1).max(255).optional(),
      accessToken: z.string().min(1).max(256).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      if (!ctx.user && !input.stripeSessionId && !input.accessToken) {
        throw orderActorError("FORBIDDEN", "You cannot confirm this order.");
      }
      const db = await getDb();
      if (!db)
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const [order] = await db.select().from(orderRequests).where(eq(orderRequests.id, input.id)).limit(1);
      if (!order) throw orderActorError("NOT_FOUND", "Order not found.");
      const storedAccessToken = await readOrderAccessToken(db, order.id);
      const allowed = await canConfirmOrder(ctx.user, order, input, storedAccessToken);
      if (!allowed) throw orderActorError("FORBIDDEN", "You cannot confirm this order.");
      await db
        .update(orderRequests)
        .set({ status: "confirmed", confirmedAt: new Date() })
        .where(eq(orderRequests.id, input.id));
      return { id: input.id, status: "confirmed" as const };
    }),

  /** Affiliate approval releases a paid customer order to its supply line. */
  affiliateApproveForInventory: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const [order] = await db.select().from(orderRequests).where(eq(orderRequests.id, input.id)).limit(1);
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
      if (!order.affiliateId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Only affiliate orders use this approval rail." });
      const access = await resolveAffiliateAccess(db, ctx.user);
      if (ctx.user.role !== "admin" && (!access || access.affiliateId !== order.affiliateId || !access.isOwner)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the originating affiliate can approve this order." });
      }
      if (order.status !== "confirmed" || !order.stripePaymentIntentId) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A paid Stripe checkout is required before affiliate review." });
      }
      if (order.orderRailStatus !== "affiliate_review") {
        throw new TRPCError({ code: "CONFLICT", message: "This order is not awaiting affiliate review." });
      }
      const lineStyleIds = ((order.lineItems ?? []) as OrderLineItem[])
        .filter((line) => line.productKind !== "surface" && line.productKind !== "hardware")
        .map((line) => line.styleId ?? order.styleId);
      const explicitSupplierIds = ((order.lineItems ?? []) as OrderLineItem[])
        .filter((line) => line.productKind !== "surface" && line.productKind !== "hardware")
        .map((line) => line.distributorId)
        .filter((id): id is number => typeof id === "number" && id > 0);
      const styleSuppliers = await loadDoorStyleLabels(db, lineStyleIds);
      const supplierIds = Array.from(new Set([
        ...explicitSupplierIds,
        ...Array.from(styleSuppliers.values()).map((style) => style.distributorId),
      ]));
      const distributorId = supplierIds.length === 1 ? supplierIds[0] : (order.distributorId ?? null);
      if (!distributorId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "No distributor line could be resolved for this order." });
      const now = new Date();
      await db.update(orderRequests).set({
        distributorId,
        orderRailStatus: "distributor_inventory_check",
        affiliateReviewedAt: now,
        affiliateReviewedByUserId: ctx.user.id,
      }).where(eq(orderRequests.id, order.id));
      return { id: order.id, orderRailStatus: "distributor_inventory_check" as const };
    }),

  /** Final affiliate sign-off authorizes fulfillment after the distributor invoice. */
  affiliateApproveDistributorInvoice: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const [order] = await db.select().from(orderRequests).where(eq(orderRequests.id, input.id)).limit(1);
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
      const access = await resolveAffiliateAccess(db, ctx.user);
      if (!order.affiliateId || (ctx.user.role !== "admin" && (!access || access.affiliateId !== order.affiliateId || !access.isOwner))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the originating affiliate can approve this distributor invoice." });
      }
      if (order.orderRailStatus !== "affiliate_invoice_review" || !order.distributorInventoryConfirmedAt) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Distributor inventory confirmation and updated invoice are required first." });
      }
      const now = new Date();
      await db.update(orderRequests).set({
        orderRailStatus: "fulfillment_authorized",
        affiliateInvoiceApprovedAt: now,
        affiliateInvoiceApprovedByUserId: ctx.user.id,
        fulfillmentAuthorizedAt: now,
      }).where(eq(orderRequests.id, order.id));
      return { id: order.id, orderRailStatus: "fulfillment_authorized" as const };
    }),

  // ─── Read one request ──────────────────────────────────────────────────────
  // Sequential ids are guessable, and the row carries customer contact and
  // shipping details. Return it only to an admin, the signed-in owner, or a
  // holder of the unguessable token issued when the order was created. Missing
  // and unauthorized lookups share one not-found error so a guess cannot
  // confirm that an id exists. The token itself is never echoed back.
  byId: publicProcedure
    .input(z.object({
      id: z.number().int().positive(),
      accessToken: z.string().min(1).max(128).optional(),
    }))
    .query(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const rows = await db
        .select()
        .from(orderRequests)
        .where(eq(orderRequests.id, input.id))
        .limit(1);
      const order = rows[0];
      const allowed = order != null && await callerCanReadOrder(ctx.user, order, input.accessToken, async (userId) => {
        const [owner] = await db
          .select({ openId: users.openId })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        return owner?.openId;
      });
      if (!order || !allowed) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
      }
      const { accessToken: _accessToken, ...detail } = order;
      // The pallet photo is part of the order the customer can already read.
      // Until the column exists this read returns nulls rather than failing.
      const palletPhoto = await readPalletPhotoForOrder(db, order.id);
      return { ...detail, ...palletPhoto };
    }),

  // ─── My requests (authenticated) ───────────────────────────────────────────
  myRequests: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return [];
    return db
      .select()
      .from(orderRequests)
      .where(eq(orderRequests.userId, ctx.user.id))
      .orderBy(desc(orderRequests.createdAt));
  }),

  // ─── Admin list ────────────────────────────────────────────────────────────
  adminList: protectedProcedure
    .input(
      z
        .object({
          status: z.enum(["draft", "submitted", "confirmed", "cancelled"]).optional(),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      const rows = await db
        .select()
        .from(orderRequests)
        .orderBy(desc(orderRequests.createdAt));
      const filtered = input?.status ? rows.filter((r) => r.status === input.status) : rows;
      return attachOrderFulfillmentOverlay(db, await enrichAdminOrderRows(db, filtered));
    }),

  // ─── Admin: orders with resolved PO SKUs ─────────────────────────────────
  // Returns every order request enriched with a `poSku` field per line item.
  // Format: {distributorCode}-{styleCode}-{distributorSku}  e.g. usd-sw-3db24
  adminListWithPoSkus: protectedProcedure
    .input(
      z
        .object({
          status: z.enum(["draft", "submitted", "confirmed", "cancelled"]).optional(),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];

      // Fetch all orders
      const rows = await db
        .select()
        .from(orderRequests)
        .orderBy(desc(orderRequests.createdAt));
      const filtered = input?.status ? rows.filter((r) => r.status === input.status) : rows;

      // Collect all unique cabinetIds and styleIds across all orders
      const cabinetIdSet = new Set<number>();
      const styleIdSet = new Set<number>();
      for (const row of filtered) {
        const lines = (row.lineItems ?? []) as OrderLineItem[];
        for (const l of lines) {
          if (l.cabinetId) cabinetIdSet.add(l.cabinetId);
          if (l.styleId) styleIdSet.add(l.styleId);
        }
        if (row.styleId) styleIdSet.add(row.styleId);
      }

      // Build a lookup: cabinetId+styleId → { distributorSku, distributorCode, styleCode, distributorId }
      type SkuKey = `${number}-${number}`;
      const skuMap = new Map<
        SkuKey,
        { distributorSku: string; distributorCode: string; styleCode: string; distributorId: number }
      >();

      if (cabinetIdSet.size > 0 && styleIdSet.size > 0) {
        const skuRows = await db
          .select({
            cabinetId: distributorSkus.cabinetId,
            styleId: distributorSkus.styleId,
            distributorSku: distributorSkus.distributorSku,
            distributorId: distributorSkus.distributorId,
            distributorCode: distributors.code,
            styleCode: doorStyles.styleCode,
          })
          .from(distributorSkus)
          .innerJoin(distributors, eq(distributorSkus.distributorId, distributors.id))
          .innerJoin(doorStyles, eq(distributorSkus.styleId, doorStyles.id))
          .where(
            and(
              inArray(distributorSkus.cabinetId, Array.from(cabinetIdSet)),
              inArray(distributorSkus.styleId, Array.from(styleIdSet)),
              eq(distributorSkus.isAvailable, true)
            )
          );
        for (const r of skuRows) {
          if (r.cabinetId == null) continue;
          const key: SkuKey = `${r.cabinetId}-${r.styleId}`;
          if (!skuMap.has(key)) {
            skuMap.set(key, {
              distributorSku: r.distributorSku,
              distributorCode: r.distributorCode,
              styleCode: r.styleCode,
              distributorId: r.distributorId,
            });
          }
        }
      }
      const skuDistributor = new Map<string, number>();
      for (const [key, sku] of skuMap) skuDistributor.set(key, sku.distributorId);
      const poLines = filtered.flatMap((row) => ((row.lineItems ?? []) as OrderLineItem[]).map((line) => {
        const nonCabinet = line.productKind === "surface" || line.productKind === "hardware";
        return {
          cabinetId: line.cabinetId,
          styleId: nonCabinet ? null : (line.styleId ?? row.styleId),
          masterCode: line.masterCode,
          rawCode: line.rawCode,
          description: line.description,
          qty: line.qty,
          doorStyle: nonCabinet ? null : (line.doorStyle ?? null),
          distributorSku: line.distributorSku,
          productKind: line.productKind,
          vendorProductId: line.vendorProductId,
        };
      }));
      const distributorCatalog = await fetchDistributorPoCatalog(db, poLines);

      // Per-style color/finish + owning distributor (for the internal build sheet).
      // The invoice is ADMIN-ONLY, so we surface the REAL supplier identity here.
      type StyleMeta = {
        distributorId: number;
        ourName: string | null;
        aliasName: string | null;
        distributorName: string;
        doorStyle: string | null;
        finish: string | null;
        color: string | null;
        woodSpecies: string | null;
        distributorCode: string;
      };
      const styleMetaMap = new Map<number, StyleMeta>();
      if (styleIdSet.size > 0) {
        const styleRows = await db
          .select({
            id: doorStyles.id,
            distributorId: doorStyles.distributorId,
            ourName: doorStyles.ourName,
            aliasName: doorStyles.aliasName,
            doorStyle: doorStyles.doorStyle,
            finish: doorStyles.finish,
            color: doorStyles.color,
            woodSpecies: doorStyles.woodSpecies,
            dName: distributors.name,
            dBrandName: distributors.brandName,
            dCode: distributors.code,
          })
          .from(doorStyles)
          .innerJoin(distributors, eq(doorStyles.distributorId, distributors.id))
          .where(inArray(doorStyles.id, Array.from(styleIdSet)));
        for (const r of styleRows) {
          styleMetaMap.set(r.id, {
            distributorId: r.distributorId,
            ourName: r.ourName,
            aliasName: r.aliasName,
            doorStyle: r.doorStyle,
            finish: r.finish,
            color: r.color,
            woodSpecies: r.woodSpecies,
            // Admin build sheet: prefer the real brand name, else the line name.
            distributorName: r.dBrandName || r.dName,
            distributorCode: r.dCode,
          });
        }
      }

      // Enrich each order's line items with a formatted poSku + color/finish, and
      // resolve the order's owning distributor (most common across lines).
      const withPoSkus = filtered.map((row) => {
        const distCount = new Map<number, number>();
        const enrichedLines = ((row.lineItems ?? []) as OrderLineItem[]).map((l) => {
          const nonCabinet = l.productKind === "surface" || l.productKind === "hardware";
          const sid = nonCabinet ? null : (l.styleId ?? row.styleId ?? null);
          const key: SkuKey | null = l.cabinetId && sid ? `${l.cabinetId}-${sid}` : null;
          const sku = key ? skuMap.get(key) : undefined;
          if (sku) distCount.set(sku.distributorId, (distCount.get(sku.distributorId) ?? 0) + 1);
          const poSku = sku
            ? `${sku.distributorCode.toLowerCase()}-${sku.styleCode.toLowerCase()}-${sku.distributorSku.toLowerCase()}`
            : null;
          const meta = sid ? styleMetaMap.get(sid) : undefined;
          const colorFinish = lineColorFinishLabel(meta);
          const lineDistributorId = resolveLineDistributorId({
            distributorId: l.distributorId,
            cabinetId: l.cabinetId,
            styleId: sid,
          }, skuDistributor, row.distributorId ?? (meta?.distributorId ?? null));
          const ownStyleName = doorStyleOwnName(meta);
          const distributorLine = lineDistributorId == null ? null : resolveDistributorPoLine({
            cabinetId: l.cabinetId,
            styleId: sid,
            masterCode: l.masterCode,
            rawCode: l.rawCode,
            description: l.description,
            qty: l.qty,
            doorStyle: nonCabinet ? null : (ownStyleName ?? l.doorStyle ?? null),
            distributorSku: l.distributorSku,
            productKind: l.productKind,
            vendorProductId: l.vendorProductId,
          }, lineDistributorId, distributorCatalog);
          return {
            ...l,
            poSku,
            distributorName: meta?.distributorName ?? null,
            colorFinish,
            distributorSku: distributorLine?.mapped ? distributorLine.sku : null,
            distributorItemName: distributorLine?.mapped ? (distributorLine.distributorItemName || null) : NO_DISTRIBUTOR_SKU_MAPPED,
            distributorDoorStyle: distributorLine?.doorStyle ?? null,
            distributorSkuMapped: distributorLine?.mapped ?? false,
          };
        });
        // Resolve the order-level distributor: prefer the most common per-line, else the order style's.
        let orderDistId: number | null = null;
        let bestN = -1;
        for (const [id, n] of Array.from(distCount.entries())) {
          if (n > bestN) {
            bestN = n;
            orderDistId = id;
          }
        }
        if (orderDistId == null) {
          const fromLine = enrichedLines.find((line) => line.productKind !== "surface" && line.productKind !== "hardware" && line.styleId);
          orderDistId = fromLine?.styleId ? styleMetaMap.get(fromLine.styleId)?.distributorId ?? null : null;
        }
        const orderDistName =
          (orderDistId != null
            ? Array.from(styleMetaMap.values()).find((m) => m.distributorId === orderDistId)?.distributorName
            : null) ?? null;
        return {
          ...row,
          lineItems: enrichedLines,
          distributorId: orderDistId,
          distributorName: orderDistName,
        };
      });
      return attachOrderFulfillmentOverlay(db, await enrichAdminOrderRows(db, withPoSkus));
    }),

  // Admin-only invoice breakdown. Costs, margin, and the Stripe fee stay off
  // the customer order read. The list uses stored charge amounts; this detail
  // may ask Stripe for amount_received and the balance-transaction fee/net
  // when the order only has a payment id.
  adminDetail: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      return loadAdminOrderDetail(db, input.id, {
        fetchStripe: async (ids) => {
          const stripe = getStripe();
          return readStripeChargeFacts({
            retrievePaymentIntent: (id) => stripe.paymentIntents.retrieve(id, { expand: ["latest_charge.balance_transaction"] }),
            retrieveCharge: (id) => stripe.charges.retrieve(id, { expand: ["balance_transaction"] }),
            retrieveBalanceTransaction: (id) => stripe.balanceTransactions.retrieve(id),
          }, ids);
        },
      });
    }),

  // Admin resend. Automatic sends are idempotent; this forces another email.
  sendToDistributor: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const result = await notifyOrderDistributors(input.id, { force: true, actor: ctx.user.name || "Admin" });
      const distributorName = result.records.find((row) => row.status === "sent")?.distributorName ?? result.records[0]?.distributorName ?? null;
      return { id: input.id, sentTo: result.sentTo, status: result.status, error: result.error, records: result.records, distributorName };
    }),

  resendDistributorEmail: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const result = await notifyOrderDistributors(input.id, { force: true, actor: ctx.user.name || "Admin" });
      const distributorName = result.records.find((row) => row.status === "sent")?.distributorName ?? result.records[0]?.distributorName ?? null;
      return { id: input.id, sentTo: result.sentTo, status: result.status, error: result.error, records: result.records, distributorName };
    }),

  markVerified: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const result = await markOrderVerified(input.id, ctx.user.name || "Admin");
      const failure = orderSchemaProcedureError(result);
      if (failure) throw failure;
      // The admin panel reads these two to report the thank-you email separately
      // from the status change, so a mail problem never looks like a failed verify.
      return { id: input.id, ...verifiedEmailResponseFields(result.customerEmail) };
    }),

  markShipped: adminProcedure
    .input(z.object({
      id: z.number().int().positive(),
      carrier: z.string().trim().max(120).optional(),
      tracking: z.string().trim().max(255).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const failure = orderSchemaProcedureError(await markOrderShipped(input.id, { by: ctx.user.name || "Admin", carrier: input.carrier, tracking: input.tracking }));
      if (failure) throw failure;
      return { id: input.id };
    }),

  markSigned: adminProcedure
    .input(z.object({
      id: z.number().int().positive(),
      signerName: z.string().trim().max(255).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const failure = orderSchemaProcedureError(await markOrderSigned(input.id, { by: ctx.user.name || "Admin", signerName: input.signerName }));
      if (failure) throw failure;
      return { id: input.id };
    }),

  /**
   * Create a hosted Stripe Checkout for an unpaid order and email the customer
   * a friendly payment link. Admins may use it on any order; an affiliate owner
   * only on an order from their own store. This is the action behind the
   * affiliate order card and the admin order page.
   */
  paymentLink: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      /** Omit for the full amount due; lower values collect a partial payment. */
      amountCents: z.number().int().positive().optional(),
      /** Free-text offer. Blank is allowed. It is never turned into a price. */
      offerText: z.string().trim().max(500).optional(),
      /** Stripe coupon id chosen from paymentLinkCoupons. Omit for no coupon. */
      couponId: z.string().trim().max(64).optional(),
    }))
    .mutation(({ ctx, input }) => createOrderPaymentLink(ctx, input.id, input.amountCents, undefined, {
      offerText: input.offerText,
      couponId: input.couponId,
    })),

  /** Admin-only alias kept for the existing admin order page. */
  adminPaymentLink: adminProcedure
    .input(z.object({
      id: z.number().int().positive(),
      amountCents: z.number().int().positive().optional(),
      /** Optional address for a link that would otherwise have nowhere to go. */
      email: z.string().trim().email().max(320).optional(),
      /** Free-text offer. Blank is allowed. It is never turned into a price. */
      offerText: z.string().trim().max(500).optional(),
      /** Stripe coupon id chosen from paymentLinkCoupons. Omit for no coupon. */
      couponId: z.string().trim().max(64).optional(),
    }))
    .mutation(({ ctx, input }) => createOrderPaymentLink(ctx, input.id, input.amountCents, input.email, {
      offerText: input.offerText,
      couponId: input.couponId,
    })),

  /** UTC send history for the admin Stripe card. Empty until docs/sql/0310 is run. */
  paymentLinkSends: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return [];
      return listPaymentLinkSends(db, input.id);
    }),

  /**
   * Live Stripe coupons for a payment link. Store owners and admins may list
   * them. An empty list means the offer stays free text.
   */
  paymentLinkCoupons: protectedProcedure
    .query(async ({ ctx }) => {
      if (ctx.user.role !== "admin") {
        const db = await getDb();
        if (!db) return [];
        const access = await resolveAffiliateAccess(db, ctx.user);
        if (!access?.isOwner) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only a store owner or a Old Guys Cabinetry admin can choose a Stripe coupon." });
        }
      }
      return listPaymentLinkCoupons(stripeCoupons);
    }),

  /**
   * Send an itemised Stripe INVOICE for an unpaid order: numbered, downloadable
   * as a PDF, re-sendable, and recorded in Stripe. This is the accounting
   * document; adminPaymentLink remains the quick checkout link.
   *
   * Line items come from the stored order lines so the customer sees the same 84
   * rows the admin sees, not one "balance due" line.
   */
  /**
   * Countertop billing for one order: billed with the order, pending
   * confirmation, or paid on its own, with the amounts held back.
   */
  adminCountertopBilling: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });
      const [order] = await db.select().from(orderRequests).where(eq(orderRequests.id, input.id)).limit(1);
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found." });
      const snapshots = await readOrderCostSnapshots(db, [order.id]);
      const commerce = snapshots.commerce.find((row) => row.orderRequestId === order.id);
      const view = await readCountertopChargeView(db, order.id, { ...order, discountCents: dollarsToCents(commerce?.discountAmount) ?? 0 });
      return {
        status: view.status,
        amounts: view.amounts,
        totalCents: view.amounts ? countertopTotalCents(view.amounts) : 0,
      };
    }),

  /**
   * Charge a countertop that was pending confirmation, on its own. The admin
   * may enter the confirmed shipping and price; tax follows the confirmed price.
   * Returns a Stripe link to send the customer. Paying it marks only the
   * countertop paid, never the order.
   */
  adminCountertopPaymentLink: adminProcedure
    .input(z.object({
      id: z.number().int().positive(),
      confirmedMerchandiseCents: z.number().int().min(0).max(100_000_000).optional(),
      confirmedShippingCents: z.number().int().min(0).max(10_000_000).optional(),
    }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });
      const [order] = await db.select().from(orderRequests).where(eq(orderRequests.id, input.id)).limit(1);
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found." });
      const snapshots = await readOrderCostSnapshots(db, [order.id]);
      const commerce = snapshots.commerce.find((row) => row.orderRequestId === order.id);
      const view = await readCountertopChargeView(db, order.id, { ...order, discountCents: dollarsToCents(commerce?.discountAmount) ?? 0 });
      if (!view.amounts || view.status == null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This order has no countertop." });
      }
      if (view.status === "billed") {
        throw new TRPCError({ code: "CONFLICT", message: "This countertop was billed with the order." });
      }
      if (view.status === "paid") {
        throw new TRPCError({ code: "CONFLICT", message: "This countertop is already paid." });
      }

      const countertopLines = ((order.lineItems as OrderLineItem[]) ?? []).filter(isCountertopOrderLine);
      const storedMerchandiseCents = view.amounts.merchandiseCents;
      const merchandiseCents = input.confirmedMerchandiseCents ?? storedMerchandiseCents;
      const discountCents = Math.min(merchandiseCents, view.amounts.discountCents);
      const shippingCents = order.deliveryMethod === "pickup" ? 0 : (input.confirmedShippingCents ?? view.amounts.shippingCents);
      const taxRate = order.taxState ? calcSalesTax(1, order.taxState)?.taxRate ?? 0 : 0;
      const taxCents = input.confirmedMerchandiseCents == null
        ? view.amounts.taxCents
        : Math.round((merchandiseCents - discountCents) * taxRate);

      const lines: import("../stripe").CheckoutLineItem[] = input.confirmedMerchandiseCents == null
        ? countertopLines
          .filter((line) => (line.linePrice ?? 0) > 0)
          .map((line) => ({
            description: line.description || line.masterCode || "Countertop",
            quantity: Math.max(1, line.qty),
            unitPriceCents: Math.round(((line.unitPrice ?? (line.linePrice ?? 0) / Math.max(1, line.qty)) * 100)),
            platformSku: line.masterCode ?? undefined,
          }))
        : [{ description: "Countertop (confirmed price)", quantity: 1, unitPriceCents: merchandiseCents }];
      if (shippingCents > 0) {
        lines.push({
          description: view.amounts.slabCount > 0 && input.confirmedShippingCents == null
            ? `Countertop shipping (${view.amounts.slabCount} ${view.amounts.slabCount === 1 ? "slab" : "slabs"} × $50)`
            : "Countertop shipping",
          quantity: 1,
          unitPriceCents: shippingCents,
        });
      }
      if (taxCents > 0) lines.push({ description: "Sales tax on countertop", quantity: 1, unitPriceCents: taxCents });
      const totalCents = lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0) - discountCents;
      if (totalCents <= 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "There is no countertop amount to charge." });
      }

      const origin = "https://www.oldguyscabinetry.com";
      const { url, sessionId } = await createCountertopBalanceSession({
        orderId: order.id,
        orderNumber: order.requestNumber,
        lineItems: lines,
        discountCents,
        customerEmail: order.originatorEmail ?? undefined,
        successUrl: `${origin}/account?payment=success`,
        cancelUrl: `${origin}/account`,
      });
      await rememberCountertopSession(db, order.id, sessionId);
      return { url, totalCents, merchandiseCents, shippingCents, taxCents, discountCents };
    }),

  adminSendInvoice: adminProcedure
    .input(z.object({ id: z.number().int().positive(), daysUntilDue: z.number().int().min(1).max(90).default(30) }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });
      const [order] = await db.select().from(orderRequests).where(eq(orderRequests.id, input.id)).limit(1);
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found." });
      if (order.paidAt) throw new TRPCError({ code: "CONFLICT", message: "This order is already paid." });
      const email = (order.originatorEmail ?? "").trim();
      if (!email) throw new TRPCError({ code: "BAD_REQUEST", message: "This order has no customer email, so an invoice cannot be sent." });

      const stripe = getStripe();
      // A countertop pending confirmation (or already paid on its own) is not
      // on this invoice. The countertop payment link charges it separately.
      const invoiceCountertop = await readCountertopChargeView(db, order.id, order);
      const holdInvoiceCountertop = invoiceCountertop.status === "pending" || invoiceCountertop.status === "paid";
      const lines = (Array.isArray(order.lineItems) ? order.lineItems : [])
        .filter((line) => !(holdInvoiceCountertop && isCountertopOrderLine(line)));
      const itemLines = lines
        .map((line) => {
          const qty = Math.max(1, Math.floor(Number(line.qty) || 0));
          const unit = Number(line.unitPrice ?? (line.linePrice != null ? line.linePrice / qty : 0));
          const amount = Math.round((Number.isFinite(unit) ? unit : 0) * 100);
          return { description: line.description || line.masterCode || "Item", qty, amount };
        })
        .filter((line) => line.amount > 0);

      if (itemLines.length === 0 && holdInvoiceCountertop) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "This order is only a countertop pending confirmation. Use the countertop payment link.",
        });
      }
      const fallbackCents = Math.round(Number(order.totalAmount ?? 0) * 100);
      if (itemLines.length === 0 && (!Number.isFinite(fallbackCents) || fallbackCents <= 0)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This order has nothing to bill." });
      }

      try {
        // Reuse the customer by email so repeat invoices stay on one record.
        const found = await stripe.customers.list({ email, limit: 1 });
        const customer = found.data[0] ?? await stripe.customers.create({
          email,
          name: order.originatorName ?? undefined,
          metadata: { orderId: String(order.id), orderNumber: order.requestNumber },
        });

        const invoice = await stripe.invoices.create({
          customer: customer.id,
          collection_method: "send_invoice",
          days_until_due: input.daysUntilDue,
          auto_advance: false,
          description: `Old Guys Cabinetry order ${order.requestNumber}`,
          metadata: { orderId: String(order.id), orderNumber: order.requestNumber, purpose: "order_invoice" },
        } as Stripe.InvoiceCreateParams);

        if (itemLines.length > 0) {
          for (const line of itemLines) {
            await stripe.invoiceItems.create({
              customer: customer.id,
              invoice: invoice.id,
              currency: "usd",
              unit_amount: line.amount,
              quantity: line.qty,
              description: line.description.slice(0, 500),
            } as Stripe.InvoiceItemCreateParams);
          }
        } else {
          await stripe.invoiceItems.create({
            customer: customer.id,
            invoice: invoice.id,
            currency: "usd",
            amount: fallbackCents,
            description: `Balance due — order ${order.requestNumber}`,
          } as Stripe.InvoiceItemCreateParams);
        }

        const finalized = await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: true });
        const sent = await stripe.invoices.sendInvoice(finalized.id);
        return {
          invoiceId: sent.id,
          number: sent.number ?? null,
          hostedUrl: sent.hosted_invoice_url ?? null,
          amountDueCents: sent.amount_due ?? null,
          emailedTo: email,
        };
      } catch (error) {
        console.error("[Orders] Could not send an invoice:", error instanceof Error ? error.message : String(error));
        throw new TRPCError({ code: "BAD_GATEWAY", message: "Stripe could not create or send the invoice." });
      }
    }),

  /**
   * Close an order that will never be collected (abandoned, written off).
   * Sets status = cancelled and records why/who/when in order_closures.
   * It does NOT set paidAt: a cancelled order must never look paid.
   */
  adminCloseUnpaid: adminProcedure
    .input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(3).max(500) }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });
      const [order] = await db
        .select({ id: orderRequests.id, requestNumber: orderRequests.requestNumber, paidAt: orderRequests.paidAt, status: orderRequests.status })
        .from(orderRequests)
        .where(eq(orderRequests.id, input.id))
        .limit(1);
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found." });
      if (order.paidAt) {
        throw new TRPCError({ code: "CONFLICT", message: "This order has a payment recorded, so it cannot be closed as unpaid." });
      }
      await db.update(orderRequests).set({ status: "cancelled" }).where(eq(orderRequests.id, order.id));
      // Audit row is best-effort: closing the order matters more than the note,
      // and 0299 may not have been run yet.
      try {
        await db.insert(orderClosures).values({
          orderRequestId: order.id,
          requestNumber: order.requestNumber,
          reason: input.reason,
          closedBy: ctx.user.name ?? "Admin",
        });
      } catch (error) {
        console.warn("[Orders] Could not record the closure reason (run docs/sql/0299):", error instanceof Error ? error.message : String(error));
      }
      return { id: order.id, closed: true as const };
    }),

  adminMarkPaid: adminProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        method: z.enum(["cash", "check", "ach", "card_external", "other"]).default("other"),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      try {
        await adminMarkOrderPaid(input.id, ctx.user.name || "Admin", input.method);
      } catch (error) {
        // Stripe is authoritative: never let a manual mark contradict it.
        if (error instanceof Error && error.message === "STRIPE_ALREADY_RECORDED") {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Stripe already records a payment for this order, so it cannot be marked manually.",
          });
        }
        throw error;
      }
      return { id: input.id };
    }),

  /**
   * Pallet photo on ship. The warehouse photographs the finished pallet; the
   * image goes into existing file storage and the order keeps its URL.
   *
   * Scoped to the order: an admin anywhere, the distributor routed the order,
   * the affiliate store that took it (or that store's team), and the customer
   * who placed it. The photo is never emailed or published from here.
   */
  uploadPalletPhoto: protectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      /// A data URL. JPEG, PNG, or WebP; the bytes decide the content type.
      dataUrl: z.string().min(32).max(12_000_000),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const [order] = await db.select().from(orderRequests).where(eq(orderRequests.id, input.id)).limit(1);
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });

      const access = ctx.user.role === "admin"
        ? null
        : await resolveAffiliateAccess(db, {
          id: ctx.user.id,
          email: ctx.user.email ?? null,
        });
      const allowed = canAccessOrderPalletPhoto(
        {
          id: ctx.user.id,
          role: ctx.user.role,
          distributorId: ctx.user.distributorId ?? null,
          approvedVendorLineId: ctx.user.approvedVendorLineId ?? null,
        },
        order,
        { affiliateIds: access ? [access.affiliateId] : [] },
      );
      if (!allowed) throw new TRPCError({ code: "FORBIDDEN", message: "You cannot add a photo to this order." });

      const stored = await storeOrderPalletPhoto({
        orderId: order.id,
        uploadedBy: ctx.user.name || ctx.user.email || `User ${ctx.user.id}`,
        dataUrl: input.dataUrl,
      });
      if (!stored.ok) {
        throw new TRPCError({
          code: stored.schemaMissing ? "PRECONDITION_FAILED" : "BAD_REQUEST",
          message: stored.message,
        });
      }
      return { id: order.id, ...stored.photo };
    }),

  backfillCrmSales: adminProcedure
    .input(z.object({ apply: z.boolean().default(false) }))
    .mutation(async ({ input }) => backfillOrderCrm(!input.apply)),

  // ─── Persisted manual-fix alias ────────────────────────────────────────────
  // When a user resolves an unrecognized order code by hand (Fix/swap), remember
  // the mapping so the same raw code auto-resolves next time. Keyed by the
  // canonicalized raw code; re-saving the same raw code re-points it (upsert).
  saveAlias: adminProcedure
    .input(
      z.object({
        rawCode: z.string().min(1).max(128),
        cabinetId: z.number().int().positive(),
        // global=true: admin saves a global alias (userId=NULL) that applies to everyone.
        // global=false/omitted: saves as a per-user private alias.
        global: z.boolean().optional().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db)
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const canon = canonicalize(input.rawCode);
      if (!canon) throw new TRPCError({ code: "BAD_REQUEST", message: "Empty code" });
      // Confirm the target cabinet exists and is active.
      const cab = await db
        .select({ id: cabinets.id })
        .from(cabinets)
        .where(and(eq(cabinets.id, input.cabinetId), eq(cabinets.isActive, true)))
        .limit(1);
      if (cab.length === 0)
        throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown cabinet" });
      const ctxUser = (ctx as { user?: { id?: number; role?: string } }).user;
      const userId = ctxUser?.id ?? null;
      // Admins saving from the import preview use global=true to create a global alias (userId=NULL).
      // Regular customers always save under their own userId (private alias).
      const isAdmin = ctxUser?.role === "admin";
      const aliasUserId = (isAdmin && input.global) ? null : userId;
      // Upsert on the composite unique key (rawCodeCanon, userId).
      await db
        .insert(codeAliases)
        .values({
          rawCodeCanon: canon,
          rawCodeSample: input.rawCode.trim().slice(0, 128),
          cabinetId: input.cabinetId,
          userId: aliasUserId,
          createdByUserId: userId,
        })
        .onDuplicateKeyUpdate({
          set: {
            cabinetId: input.cabinetId,
            rawCodeSample: input.rawCode.trim().slice(0, 128),
            updatedAt: new Date(),
          },
        });
      return { ok: true, rawCodeCanon: canon, global: aliasUserId === null };
    }),

  // List saved aliases (admin-only) for review/management.
  getAliases: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
    const db = await getDb();
    if (!db) return [];
    return db
      .select({
        id: codeAliases.id,
        rawCodeCanon: codeAliases.rawCodeCanon,
        rawCodeSample: codeAliases.rawCodeSample,
        cabinetId: codeAliases.cabinetId,
        masterCode: cabinets.masterCode,
        description: cabinets.description,
        updatedAt: codeAliases.updatedAt,
      })
      .from(codeAliases)
      .leftJoin(cabinets, eq(codeAliases.cabinetId, cabinets.id))
      .orderBy(desc(codeAliases.updatedAt));
  }),

  // ─── Admin: delete order request(s) (for testing/cleanup) ──────────────────
  // orderRequests is self-contained (line items live in the JSON `lineItems`
  // column), so deleting a row removes the whole order — no separate cascade.
  // adminDelete: remove one or more orders by id.
  adminDelete: protectedProcedure
    .input(z.object({ ids: z.array(z.number().int().positive()).min(1) }))
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB unavailable" });
      await db.delete(orderRequests).where(inArray(orderRequests.id, input.ids));
      return { deleted: input.ids.length };
    }),

  // ─── Admin: QuickBooks CSV export ────────────────────────────────────────────
  // Returns orders as a QuickBooks IIF-compatible CSV string that can be imported
  // directly into QuickBooks Online or Desktop via the CSV import wizard.
  // Columns follow the QBO Sales Receipt import format:
  //   TxnType, Date, Num, Name, Memo, ItemDescription, ItemQuantity, ItemRate, ItemAmount, TaxAmount, TxnTaxCodeRef, TotalAmt
  exportQBO: protectedProcedure
    .input(
      z.object({
        fromDate: z.string().optional(), // ISO date string e.g. "2025-01-01"
        toDate: z.string().optional(),
        status: z.enum(["draft", "submitted", "confirmed", "cancelled"]).optional(),
      }).optional()
    )
    .query(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return { csv: "", filename: "quickbooks-orders.csv", count: 0 };

      let rows = await db
        .select()
        .from(orderRequests)
        .orderBy(desc(orderRequests.createdAt));

      // Apply filters
      if (input?.status) rows = rows.filter((r) => r.status === input.status);
      if (input?.fromDate) {
        const from = new Date(input.fromDate);
        rows = rows.filter((r) => new Date(r.createdAt) >= from);
      }
      if (input?.toDate) {
        const to = new Date(input.toDate);
        to.setHours(23, 59, 59, 999);
        rows = rows.filter((r) => new Date(r.createdAt) <= to);
      }

      if (rows.length === 0) return { csv: "", filename: "quickbooks-orders.csv", count: 0 };

      // Build QuickBooks Sales Receipt CSV
      const headers = [
        "TxnType",
        "Date",
        "Num",
        "Name",
        "Memo",
        "ItemDescription",
        "ItemQuantity",
        "ItemRate",
        "ItemAmount",
        "TaxAmount",
        "TaxState",
        "TaxRate",
        "TotalAmt",
        "Status",
      ];

      const escCsv = (v: unknown) => {
        const s = v == null ? "" : String(v);
        return s.includes(",") || s.includes('"') || s.includes("\n")
          ? `"${s.replace(/"/g, '""')}"`
          : s;
      };

      const csvLines: string[] = [headers.join(",")];

      for (const row of rows) {
        const lines = ((row.lineItems ?? []) as OrderLineItem[]);
        const date = new Date(row.createdAt).toLocaleDateString("en-US");
        const customerName = row.originatorName || row.originatorEmail || "Guest";
        const subtotal = parseFloat(row.totalAmount ?? "0") || 0;
        const taxAmt = parseFloat(row.taxAmount ?? "0") || 0;
        const grandTotal = subtotal + taxAmt;
        const memo = `Old Guys Cabinetry Order ${row.requestNumber} — ${row.styleName || ""} ${row.tier}`;

        if (lines.length === 0) {
          // Order with no line items — single summary row
          csvLines.push([
            "Sales Receipt",
            date,
            row.requestNumber,
            customerName,
            memo,
            "Cabinet Order",
            "1",
            subtotal.toFixed(2),
            subtotal.toFixed(2),
            taxAmt.toFixed(2),
            row.taxState ?? "",
            row.taxRate ? (parseFloat(row.taxRate) * 100).toFixed(2) + "%" : "",
            grandTotal.toFixed(2),
            row.status,
          ].map(escCsv).join(","));
        } else {
          // First line: full header info + first item
          for (let i = 0; i < lines.length; i++) {
            const l = lines[i] as OrderLineItem;
            const qty = l.qty ?? 1;
            const rate = l.unitPrice ?? 0;
            const lineAmt = l.linePrice ?? (qty * rate);
            csvLines.push([
              "Sales Receipt",
              i === 0 ? date : "",
              i === 0 ? row.requestNumber : "",
              i === 0 ? customerName : "",
              i === 0 ? memo : "",
              l.description || l.masterCode || "",
              qty,
              rate.toFixed(2),
              lineAmt.toFixed(2),
              i === lines.length - 1 ? taxAmt.toFixed(2) : "",
              i === lines.length - 1 ? (row.taxState ?? "") : "",
              i === lines.length - 1 ? (row.taxRate ? (parseFloat(row.taxRate) * 100).toFixed(2) + "%" : "") : "",
              i === lines.length - 1 ? grandTotal.toFixed(2) : "",
              i === 0 ? row.status : "",
            ].map(escCsv).join(","));
          }
        }
      }

      const csv = csvLines.join("\n");
      const date = new Date().toISOString().slice(0, 10);
      return { csv, filename: `old-guys-cabinetry-qbo-${date}.csv`, count: rows.length };
    }),

  // adminDeleteAll: clear all orders, optionally only those matching a status
  // (e.g. all "draft"/"submitted" test orders). Omit status to wipe everything.
  adminDeleteAll: protectedProcedure
    .input(
      z
        .object({
          status: z.enum(["draft", "submitted", "confirmed", "cancelled"]).optional(),
        })
        .optional()
    )
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB unavailable" });
      const rows = input?.status
        ? await db.select({ id: orderRequests.id }).from(orderRequests).where(eq(orderRequests.status, input.status))
        : await db.select({ id: orderRequests.id }).from(orderRequests);
      const ids = rows.map((r) => r.id);
      if (ids.length === 0) return { deleted: 0 };
      await db.delete(orderRequests).where(inArray(orderRequests.id, ids));
      return { deleted: ids.length };
    }),

  // ─── Stripe Checkout return status ────────────────────────────────────────
  // Stripe redirects with its unguessable session identifier. This public read
  // intentionally exposes only the confirmation state and money breakdown for
  // that one checkout session, never customer contact or payment-card data.
  stripeCheckoutStatus: publicProcedure
    .input(z.object({ sessionId: z.string().min(8).max(255) }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const rows = await db
        .select()
        .from(orderRequests)
        .where(eq(orderRequests.stripeSessionId, input.sessionId))
        .limit(1);
      const order = rows[0];
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Checkout session not found." });

      const statusSnapshots = await readOrderCostSnapshots(db, [order.id]);
      const statusCommerce = statusSnapshots.commerce.find((row) => row.orderRequestId === order.id);
      const statusDiscountCents = dollarsToCents(statusCommerce?.discountAmount) ?? 0;
      // The amount shown is what the order payment collected: a held countertop
      // is not part of it.
      const statusCountertop = await readCountertopChargeView(db, order.id, { ...order, discountCents: statusDiscountCents });
      const statusDue = orderAmountsDueNow({
        merchandiseCents: Math.max(0, Math.round(Number(order.totalAmount ?? 0) * 100)),
        discountCents: statusDiscountCents,
        freightCents: order.deliveryMethod === "pickup" ? 0 : order.freightQuoteCents,
        taxCents: Math.max(0, Math.round(Number(order.taxAmount ?? 0) * 100)),
      }, statusCountertop.status, statusCountertop.amounts);
      const merchandiseCents = statusDue.merchandiseCents;
      const freightCents = statusDue.freightCents;
      const salesTaxCents = statusDue.taxCents;
      const discountCents = Math.min(merchandiseCents, statusDue.discountCents);
      return {
        requestNumber: order.requestNumber,
        countertopStatus: statusCountertop.status,
        paid: order.status === "confirmed" && Boolean(order.stripePaymentIntentId),
        paymentPending: order.status === "submitted",
        amountCents: merchandiseCents - discountCents + freightCents + salesTaxCents,
        breakdown: {
          merchandiseCents,
          discountCents,
          freightCents,
          salesTaxCents,
          damageFeeCents: 0,
          techFeeCents: 0,
          cardFeeCents: 0,
        },
      };
    }),

  // ─── Stripe Checkout Session ──────────────────────────────────────────────
  // Creates a Stripe-hosted payment page for an existing, submitted order
  // request. Every chargeable amount comes from the persisted order and current
  // approved fee settings — never from a browser amount input.
  createStripeCheckout: protectedProcedure
    .input(
      z.object({
        orderRequestId: z.number().int().positive(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });

      const rows = await db
        .select()
        .from(orderRequests)
        .where(eq(orderRequests.id, input.orderRequestId))
        .limit(1);
      const order = rows[0];
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found" });
      if (order.userId !== ctx.user.id && ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot pay for another customer's order." });
      }
      if (order.status === "confirmed") {
        throw new TRPCError({ code: "CONFLICT", message: "This order has already been paid and confirmed." });
      }
      if (order.status !== "submitted") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Submit the order for review before opening secure checkout." });
      }
      if (!canCaptureShippingPayment(order.shippingQuoteStatus)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Payment is on hold until the team returns a manual shipping quote for this invoice.",
        });
      }

      const lineItems = (order.lineItems as OrderLineItem[]) ?? [];
      if (lineItems.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Order has no line items" });
      }
      const checkoutStyles = await loadDoorStyleLabels(db, lineItems.map((line) => line.styleId));
      const checkoutSnapshots = await readOrderCostSnapshots(db, [order.id]);
      const checkoutCommerce = checkoutSnapshots.commerce.find((row) => row.orderRequestId === order.id);
      const orderDiscountCents = dollarsToCents(checkoutCommerce?.discountAmount) ?? 0;
      // A countertop that is pending confirmation (or was already paid on its
      // own) is not part of this payment: its lines, its shipping and the tax
      // on it are left out. Only a state ticked in admin bills it here.
      const countertop = await readCountertopChargeView(db, order.id, { ...order, discountCents: orderDiscountCents });
      const countertopHeld = countertop.status === "pending" || countertop.status === "paid";

      // Build Stripe line items from the order. Each cabinet line names its own style.
      const stripeLines: import("../stripe").CheckoutLineItem[] = lineItems
        .filter((l) => l.linePrice != null && l.linePrice > 0)
        .filter((l) => !(countertopHeld && isCountertopOrderLine(l)))
        .map((l) => ({
          description: checkoutLineDescription(l, l.productKind === "surface" || l.productKind === "hardware"
            ? null
            : (l.styleId != null ? composeDoorStyleLabel(checkoutStyles.get(l.styleId)) : l.doorStyle)),
          quantity: l.qty,
          unitPriceCents: Math.round(((l.unitPrice ?? l.linePrice! / l.qty) * 100)),
          platformSku: l.masterCode ?? undefined,
        }));

      const merchandiseCents = stripeLines.reduce(
        (sum, line) => sum + line.unitPriceCents * line.quantity,
        0,
      );
      if (merchandiseCents <= 0) {
        if (countertopHeld) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "This order is only a countertop. It is billed separately once its price and shipping are confirmed.",
          });
        }
        throw new TRPCError({ code: "BAD_REQUEST", message: "No priced items are available to charge." });
      }
      const dueNow = orderAmountsDueNow({
        merchandiseCents,
        discountCents: orderDiscountCents,
        freightCents: order.deliveryMethod === "pickup" ? 0 : order.freightQuoteCents,
        taxCents: Math.max(0, Math.round(Number(order.taxAmount ?? 0) * 100)),
      }, countertopHeld ? "pending" : null, countertop.amounts);
      const couponDiscountCents = Math.min(merchandiseCents, dueNow.discountCents);

      // Freight minus the countertop's own shipping when the countertop is held.
      const verifiedFreightCents = dueNow.freightCents;
      if (order.deliveryMethod === "ship" && !order.freightQuoteVerified) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "A verified shipping quote must be attached before payment.",
        });
      }

      // Add only the server-verified freight snapshot stored on the order.
      if (verifiedFreightCents > 0) {
        stripeLines.push({
          description: "LTL Freight Shipping",
          quantity: 1,
          unitPriceCents: verifiedFreightCents,
        });
      }

      const salesTaxCents = dueNow.taxCents;
      if (salesTaxCents > 0) {
        stripeLines.push({ description: "Sales tax", quantity: 1, unitPriceCents: salesTaxCents });
      }

      if (stripeLines.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No priced items to charge" });
      }

      const origin = (ctx.req as import("express").Request).headers.origin as string ?? "https://www.oldguyscabinetry.com";
      let checkoutPathPrefix = "";
      if (order.affiliateId) {
        const affiliateRows = await db
          .select({ slug: affiliates.slug })
          .from(affiliates)
          .where(eq(affiliates.id, order.affiliateId))
          .limit(1);
        if (affiliateRows[0]?.slug) checkoutPathPrefix = `/store/${affiliateRows[0].slug}`;
      }
      const { url, sessionId } = await createCheckoutSession({
        orderId: order.id,
        orderNumber: order.requestNumber,
        lineItems: stripeLines,
        customerEmail: order.originatorEmail ?? ctx.user.email ?? undefined,
        customerName: order.originatorName ?? ctx.user.name ?? undefined,
        affiliateId: order.affiliateId,
        userId: ctx.user.id,
        discountCents: couponDiscountCents,
        couponCode: checkoutCommerce?.couponCode ?? null,
        successUrl: `${origin}${checkoutPathPrefix}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${origin}${checkoutPathPrefix}/checkout/cancelled?order=${order.id}`,
      });

      return {
        url,
        sessionId,
        amountCents: merchandiseCents - couponDiscountCents + verifiedFreightCents + salesTaxCents,
        breakdown: {
          merchandiseCents,
          discountCents: couponDiscountCents,
          freightCents: verifiedFreightCents,
          salesTaxCents,
          damageFeeCents: 0,
          techFeeCents: 0,
          cardFeeCents: 0,
        },
      };
    }),
});
