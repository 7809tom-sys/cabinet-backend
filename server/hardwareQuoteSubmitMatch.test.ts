/**
 * Checkout loop: an affiliate store with a hardware sale price (or a category
 * markup) used to get a hardware shipping quote priced as list + store markup,
 * while submit priced the same pull at the sale price. Submit then rejected
 * every fresh token with "The Hardware Resources shipping quote no longer
 * matches this order", and the customer looped. Both now use
 * lib/storeHardwarePrice, so a fresh quote passes submit.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { DEFAULT_PRICING_SETTINGS } from "../shared/pricing";
import { hardwareRetailCents } from "../shared/hardwareCommerce";
import {
  affiliates,
  distributors,
  hardwareCategoryAffiliateMarkups,
  hardwareShippingProfiles,
  vendorProducts,
} from "../drizzle/schema";

const { getDbMock, state } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  state: {
    inserted: [] as Array<Record<string, unknown>>,
    hardwareRows: [] as unknown[],
    hardwareMarkups: [] as unknown[],
  },
}));

vi.mock("./db", () => ({
  getDb: getDbMock,
  hasPositivePublishedCabinetPrice: () => ({}),
  notInConflict: () => ({}),
  getPricingSettings: async () => DEFAULT_PRICING_SETTINGS,
  getPlatformPricingSettings: async () => DEFAULT_PRICING_SETTINGS,
}));
vi.mock("./lib/orderCostSnapshot", () => ({
  withDistributorCostSnapshots: async (_db: unknown, lines: unknown) => lines,
  persistOrderCostSnapshot: async () => {},
  readOrderCostSnapshots: async () => ({ commerce: [], lines: [] }),
}));
vi.mock("./lib/orderSideEffects", () => ({
  onOrderPlaced: async () => {},
  adminMarkOrderPaid: async () => {},
  attachOrderFulfillmentOverlay: async () => {},
  backfillOrderCrm: async () => {},
  markOrderShipped: async () => {},
  markOrderSigned: async () => {},
  markOrderVerified: async () => {},
  notifyOrderDistributors: async () => {},
}));
vi.mock("./lib/crmPipelineAttach", () => ({
  ensureAffiliatePipelineDeal: async () => ({ created: false, id: 1 }),
}));
vi.mock("./_core/crmWebhook", () => ({ emitCrmEvent: () => {} }));
vi.mock("./lib/warehouseRecords", () => ({
  closedWarehouseZipsByDistributor: async () => new Map(),
}));
vi.mock("./lib/affiliateFeaturePublish", () => ({ guardAffiliateFeature: async () => {} }));
vi.mock("./lib/affiliateCatalogGate", () => ({
  loadAffiliateCatalogGate: async () => null,
  hiddenNumericIds: () => [],
}));

import { hardwareRouter } from "./routers/hardware";
import { ordersRouter } from "./routers/orders";

const AFFILIATE = {
  id: 9,
  slug: "firstclass",
  status: "active",
  storefrontEnabled: true,
  defaultMarkupBps: 4000,
  categoryMarkupJson: null,
  hardwareMarkupBps: 2500,
  pricingTierId: null,
  referralCode: "FIRSTCLASS",
};
const HARDWARE_LINE = { id: 31, code: "HR", warehouseZips: ["30301"], isActive: true };

function rowsFor(table: unknown): unknown[] {
  if (table === affiliates) return [AFFILIATE];
  if (table === distributors) return [HARDWARE_LINE];
  if (table === hardwareShippingProfiles) return [];
  if (table === vendorProducts) return state.hardwareRows;
  if (table === hardwareCategoryAffiliateMarkups) return state.hardwareMarkups;
  return [];
}

function fluent() {
  const current: { table?: unknown } = {};
  const api = {
    from(table: unknown) { current.table = table; return api; },
    innerJoin() { return api; },
    leftJoin() { return api; },
    where() { return api; },
    orderBy() { return api; },
    groupBy() { return api; },
    set() { return api; },
    limit() { return Promise.resolve(rowsFor(current.table)); },
    then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
      return Promise.resolve(rowsFor(current.table)).then(resolve, reject);
    },
  };
  return api;
}

function installDb() {
  const db = {
    select: () => fluent(),
    insert: () => ({
      values: (value: unknown) => {
        state.inserted.push((Array.isArray(value) ? value[0] : value) as Record<string, unknown>);
        return Promise.resolve([{ insertId: 601 }]);
      },
    }),
    update: () => fluent(),
    execute: async () => [[]],
  };
  getDbMock.mockResolvedValue({ ...db, transaction: async (run: (tx: typeof db) => unknown) => run(db) });
}

function ctx(): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
  };
}

const ADDRESS = { line1: "1 Main St", line2: null, city: "Atlanta", state: "GA", zip: "30303" };

// A store sale price on the pull: $15.00, not list $10.00 + 25% = $12.50.
const salePull = {
  id: 77,
  vendorSku: "PULL-1",
  name: "Bar pull",
  description: "Bar pull",
  category: "Pulls",
  listPrice: "10.00",
  yourCost: "4.00",
  affiliateSalePrice: "15.00",
};

async function quoteToken(qty: number) {
  const quote = await hardwareRouter.createCaller(ctx()).quote({
    items: [{ vendorProductId: 77, qty }],
    affiliateSlug: "firstclass",
    containsKitchenMerchandise: false,
    deliveryAddress: ADDRESS,
  });
  return quote;
}

async function submitShipped(token: string | null | undefined, qty: number) {
  return ordersRouter.createCaller(ctx()).createRequest({
    storeScope: "firstclass",
    source: "manual",
    tier: "Homeowner",
    submit: true,
    deliveryMethod: "ship",
    deliveryLocationType: "business",
    shippingAddressLine1: ADDRESS.line1,
    shippingCity: ADDRESS.city,
    shippingState: ADDRESS.state,
    zip: ADDRESS.zip,
    originatorEmail: "buyer@example.com",
    hardwareFreightQuoteToken: token ?? undefined,
    lineItems: [{
      cabinetId: null,
      masterCode: "HW-1",
      description: "Pull",
      qty,
      unitPrice: 0.01,
      linePrice: 0.01 * qty,
      styleId: null,
      productKind: "hardware" as const,
      vendorProductId: 77,
      matched: true,
    }],
  });
}

describe("hardware quote priced exactly like submit (checkout loop)", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-freight-quotes";
    state.inserted = [];
    state.hardwareRows = [{ ...salePull }];
    state.hardwareMarkups = [];
    installDb();
  });

  it("an affiliate store with a hardware sale price gets a quote that passes submit", async () => {
    const quote = await quoteToken(3);
    expect(quote.available).toBe(true);
    expect(quote.merchandiseCents).toBe(4500);
    // The old quote priced list + store markup, which submit never matched.
    expect(quote.merchandiseCents).not.toBe(hardwareRetailCents("10.00", 2500)! * 3);

    const created = await submitShipped(quote.quoteToken, 3);
    expect(created.id).toBe(601);
    const order = state.inserted.find((row) => Array.isArray(row.lineItems)) as
      { lineItems: Array<{ productKind?: string; unitPrice: number; linePrice: number }> } | undefined;
    const pull = order?.lineItems.find((line) => line.productKind === "hardware");
    expect(pull?.unitPrice).toBe(15);
    expect(pull?.linePrice).toBe(45);
  });

  it("a category affiliate markup also gets a quote that passes submit", async () => {
    state.hardwareRows = [{ ...salePull, affiliateSalePrice: null }];
    state.hardwareMarkups = [{ category: "Pulls", affiliateMarkupBps: 13333 }];
    const quote = await quoteToken(7);
    expect(quote.available).toBe(true);
    await expect(submitShipped(quote.quoteToken, 7)).resolves.toMatchObject({ id: 601 });
  });

  it("still rejects a token for different contents", async () => {
    const quote = await quoteToken(2);
    await expect(submitShipped(quote.quoteToken, 3)).rejects.toThrow(
      "The Hardware Resources shipping quote no longer matches this order. Request a new quote.",
    );
  });
});
