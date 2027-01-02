/**
 * Countertop quote intake.
 *
 * Every order that contains a countertop line lands in the Countertop Quotes
 * queue with both plans attached: the countertop plan (the quoteable surface
 * lines) and the designer plan (the saved 3D layout snapshot the top is priced
 * against). The standalone quote form keeps its own path; this module is the
 * order path, and it is idempotent on the order request id so a retry or a
 * backfill run never creates a second quote for the same order.
 */
import { desc, eq } from "drizzle-orm";
import {
  countertopQuotes,
  kitchenDesigns,
  threeDRoomShares,
  type OrderLineItem,
} from "../../drizzle/schema";
import type { getDb } from "../db";
import { isPelicanSlabLine } from "./pelicanSlabQuoteEmail";
import { attachFabShopsToNewQuote } from "./fabShops";
import { findCountertopCatalogMatch, type CountertopCatalogMatch } from "./countertopCatalogMatch";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type KitchenDesignRow = typeof kitchenDesigns.$inferSelect;

/** Same origin the frontend's designShare uses for /design/session/<token>. */
const DESIGNER_SHARE_ORIGIN = "https://www.oldguyscabinetry.com";

export type CountertopPlanLine = {
  sku: string | null;
  description: string | null;
  category: string | null;
  quantity: number;
  unitPrice: number | null;
  /** Distributor cost per slab from the order cost snapshot; null when unknown. */
  unitCost: number | null;
  lineTotal: number | null;
};

export type CountertopPlanPayload = {
  planId: string;
  orderRequestNumber: string;
  materialSku: string | null;
  materialName: string | null;
  /** Lines the customer ordered; the countertop is priced from these. */
  lines: CountertopPlanLine[];
  /** The order does not measure the top, so footage is settled at quote time. */
  totalSqFt: number | null;
  linearFt: number | null;
  /** Slabs on the order: countertop qty is one slab each (shippingRules). */
  slabCount: number;
  /** One truck carries this many slabs; larger jobs split across loads. */
  truckloadCapacity: number;
  truckloads: number;
  cutouts: Array<{ type: string; notes?: string }>;
  notes: string | null;
  /** Catalog product matched from the design surface, with its cost and sale. */
  catalogMatch?: CountertopCatalogMatch | null;
};

export type DesignerPlanPayload = {
  designId: string;
  designName: string | null;
  layoutType: string | null;
  roomDimensionsIn: Record<string, unknown> | null;
  sceneSnapshot: {
    roomData: Record<string, unknown> | null;
    placedCabinets: unknown[];
    selectedSurfaces: unknown[];
    styleId: number | null;
  };
  /** Openable 3D design link, when the design has a share session. */
  planExportUrl: string | null;
  updatedAt: string | null;
};

type CountertopLineInput = Pick<OrderLineItem, "productKind" | "category" | "description" | "qty">;

/** True when this order line is a countertop (supplier slab / countertop lane). */
export function isCountertopOrderLine(line: CountertopLineInput | null | undefined): boolean {
  if (!line) return false;
  return isPelicanSlabLine({
    productKind: line.productKind ?? null,
    category: line.category ?? null,
    description: line.description ?? null,
    qty: line.qty ?? 1,
  });
}

export function countertopOrderLines(lines: readonly OrderLineItem[]): OrderLineItem[] {
  return lines.filter((line) => isCountertopOrderLine(line));
}

export function countertopPlanForOrder(input: {
  orderRequestId: number;
  requestNumber: string;
  lines: readonly OrderLineItem[];
  notes?: string | null;
}): CountertopPlanPayload | null {
  const lines = countertopOrderLines(input.lines);
  if (lines.length === 0) return null;
  const mapped: CountertopPlanLine[] = lines.map((line) => ({
    sku: (line.masterCode ?? line.rawCode ?? null) || null,
    description: line.description ?? null,
    category: line.category ?? null,
    quantity: Number(line.qty) || 1,
    unitPrice: line.unitPrice == null ? null : Number(line.unitPrice),
    unitCost: line.unitDistributorCost == null ? null : Number(line.unitDistributorCost),
    lineTotal: line.linePrice == null ? null : Number(line.linePrice),
  }));
  // Countertop qty is one slab per unit (the designer already sends slabs), so
  // the truckload count is the ordered slab count over the 40-slab limit.
  const slabCount = mapped.reduce((sum, line) => sum + Math.max(0, Math.round(line.quantity)), 0);
  const truckloadCapacity = 40;
  return {
    planId: `order:${input.orderRequestId}`,
    orderRequestNumber: input.requestNumber,
    materialSku: mapped[0]?.sku ?? null,
    materialName: mapped[0]?.description ?? null,
    lines: mapped,
    totalSqFt: null,
    linearFt: null,
    slabCount,
    truckloadCapacity,
    truckloads: Math.max(1, Math.ceil(slabCount / truckloadCapacity)),
    cutouts: [],
    notes: input.notes ?? null,
  };
}

/**
 * The saved 3D designer plan as a self-contained snapshot. The quote keeps its
 * own copy: the saved design can be edited later, and the quote has to price
 * the layout that was ordered, not whatever the designer shows next week.
 */
export function designerPlanForDesign(design: KitchenDesignRow | null | undefined): DesignerPlanPayload | null {
  if (!design) return null;
  return {
    designId: String(design.id),
    designName: design.name ?? null,
    layoutType: design.roomType ?? null,
    roomDimensionsIn: (design.roomData as Record<string, unknown> | null) ?? null,
    sceneSnapshot: {
      roomData: (design.roomData as Record<string, unknown> | null) ?? null,
      placedCabinets: Array.isArray(design.placedCabinets) ? design.placedCabinets : [],
      selectedSurfaces: Array.isArray(design.selectedSurfaces) ? design.selectedSurfaces : [],
      styleId: design.selectedStyleId ?? null,
    },
    planExportUrl: null,
    updatedAt: design.updatedAt instanceof Date ? design.updatedAt.toISOString() : null,
  };
}

export type EnsureCountertopQuoteResult = { quoteId: number; created: boolean };

/**
 * Creates the countertop quote for one order, or refreshes the plans on the one
 * that already exists. Returns null when the order has no countertop line or no
 * contact email to put on the quote.
 */
export async function ensureCountertopQuoteForOrder(
  db: Db,
  input: {
    orderRequestId: number;
    requestNumber: string;
    userId: number | null;
    affiliateId: number | null;
    contactName: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
    zip: string | null;
    lines: readonly OrderLineItem[];
    notes?: string | null;
    kitchenDesignId?: number | null;
  },
): Promise<EnsureCountertopQuoteResult | null> {
  const countertopPlan = countertopPlanForOrder(input);
  if (!countertopPlan) return null;

  // Match the design's surface to the supplier catalog. The order usually
  // carries both prices; when it does not, the match supplies cost and the
  // markup-based sale price so the quote is still priced.
  const firstLine = countertopPlan.lines[0];
  const catalogMatch = await findCountertopCatalogMatch(db, {
    sku: firstLine?.sku,
    name: firstLine?.description ?? countertopPlan.materialName,
  });
  if (catalogMatch) countertopPlan.catalogMatch = catalogMatch;
  const quotedPrice = firstLine?.unitPrice ?? catalogMatch?.salePrice ?? null;
  const fabricatorCost = firstLine?.unitCost ?? catalogMatch?.cost ?? null;

  const design = input.kitchenDesignId == null
    ? null
    : (await db
      .select()
      .from(kitchenDesigns)
      .where(eq(kitchenDesigns.id, input.kitchenDesignId))
      .limit(1))[0] ?? null;
  const designerPlan = designerPlanForDesign(design);
  if (design && designerPlan) {
    // The admin card can always open the saved design in the designer by id.
    // A 3D share session is nicer for a fabricator, so prefer it when one exists.
    designerPlan.planExportUrl = `${DESIGNER_SHARE_ORIGIN}/design?load=${design.id}`;
    try {
      const [share] = await db
        .select({ token: threeDRoomShares.token })
        .from(threeDRoomShares)
        .where(eq(threeDRoomShares.kitchenDesignId, design.id))
        .orderBy(desc(threeDRoomShares.updatedAt))
        .limit(1);
      if (share?.token) {
        designerPlan.planExportUrl = `${DESIGNER_SHARE_ORIGIN}/design/session/${encodeURIComponent(share.token)}`;
      }
    } catch {
      // Older databases may not have the share table; the designer link stands.
    }
  }

  const [existing] = await db
    .select({ id: countertopQuotes.id })
    .from(countertopQuotes)
    .where(eq(countertopQuotes.orderRequestId, input.orderRequestId))
    .limit(1);

  if (existing) {
    await db
      .update(countertopQuotes)
      .set({
        kitchenDesignId: design?.id ?? null,
        countertopPlan,
        designerPlan,
        roomData: (design?.roomData as object | null) ?? null,
        placedCabinets: Array.isArray(design?.placedCabinets) ? design.placedCabinets as object[] : null,
        material: countertopPlan.materialName?.slice(0, 128) ?? null,
        updatedAt: new Date(),
      })
      .where(eq(countertopQuotes.id, existing.id));
    await attachFabShopsToNewQuote(db, { id: existing.id, zip: input.zip });
    return { quoteId: existing.id, created: false };
  }

  // An order can carry no email. The quote is created anyway: the owner records
  // the fabricator's email when a deal with the shop is negotiated, and a
  // missing address must never keep a countertop order out of the queue.
  const contactEmail = (input.contactEmail ?? "").trim() || null;

  const result = await db.insert(countertopQuotes).values({
    userId: input.userId,
    affiliateId: input.affiliateId,
    contactName: input.contactName,
    contactEmail,
    contactPhone: input.contactPhone,
    zip: input.zip,
    material: countertopPlan.materialName?.slice(0, 128) ?? null,
    // Price per slab: the order line first, then the catalog match (supplier
    // cost and the category markup applied to it).
    quotedPrice: quotedPrice == null ? null : String(quotedPrice),
    fabricatorCost: fabricatorCost == null ? null : String(fabricatorCost),
    // Footage is settled when the top is measured; the order only carries the
    // ordered surface lines, not the fabrication takeoff.
    squareFeet: "0.00",
    linearFeet: "0.00",
    hasIsland: false,
    roomData: (design?.roomData as object | null) ?? null,
    placedCabinets: Array.isArray(design?.placedCabinets) ? design.placedCabinets as object[] : null,
    notes: input.notes ?? null,
    orderRequestId: input.orderRequestId,
    kitchenDesignId: design?.id ?? null,
    sourceType: "order",
    countertopPlan,
    designerPlan,
    status: "new",
  });
  const insertId = (result as unknown as [{ insertId: number }])[0].insertId;
  // Route it: save the nearest approved fabrication shops on the quote so the
  // admin queue opens with candidates ready. This sends nothing by itself; the
  // package is dispatched from the quote card once the shop is chosen.
  await attachFabShopsToNewQuote(db, { id: insertId, zip: input.zip });
  return { quoteId: insertId, created: true };
}
