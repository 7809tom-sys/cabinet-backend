/**
 * The hardware catalog showed affiliate customers list + store markup, while
 * checkout charged the store's hardware sale price or category markup. The
 * catalog now prices through lib/storeHardwarePrice, the same as the quote and
 * submit, so the price shown is the price charged.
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
    hardwareRows: [] as Array<Record<string, unknown>>,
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

function rowsFor(table: unknown): Array<Record<string, unknown>> {
  if (table === affiliates) return [AFFILIATE];
  if (table === distributors) return [HARDWARE_LINE];
  if (table === hardwareShippingProfiles) return [];
  if (table === vendorProducts) return state.hardwareRows;
  if (table === hardwareCategoryAffiliateMarkups) return state.hardwareMarkups as Array<Record<string, unknown>>;
  return [];
}

// Column object -> property name, so each select returns only what it asked for.
const vendorColumnKeys = new Map<unknown, string>(
  Object.entries(vendorProducts as unknown as Record<string, unknown>).map(([key, column]) => [column, key]),
);

function project(fields: Record<string, unknown> | undefined, rows: Array<Record<string, unknown>>, table: unknown) {
  if (!fields || table !== vendorProducts) return rows;
  return rows.map((row) => Object.fromEntries(Object.entries(fields).map(([alias, column]) => {
    const key = vendorColumnKeys.get(column);
    return [alias, key ? row[key] ?? null : rows.length];
  })));
}

function fluent(fields?: Record<string, unknown>) {
  const current: { table?: unknown } = {};
  const result = () => Promise.resolve(project(fields, rowsFor(current.table), current.table));
  const api = {
    from(table: unknown) { current.table = table; return api; },
    innerJoin() { return api; },
    leftJoin() { return api; },
    where() { return api; },
    orderBy() { return api; },
    groupBy() { return api; },
    set() { return api; },
    limit() { return api; },
    offset() { return api; },
    then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
      return result().then(resolve, reject);
    },
  };
  return api;
}

function installDb() {
  const db = {
    select: (fields?: Record<string, unknown>) => fluent(fields),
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

const pull = {
  id: 77,
  vendorSku: "PULL-1",
  name: "Bar pull",
  description: "Bar pull",
  category: "Pulls",
  hardwareCollection: "Bar",
  hardwareProductType: "Pull",
  hardwareFinish: "Black",
  hardwareConfigurationKey: "bar-pull",
  hardwareConfigurationLabel: "128 mm",
  listPrice: "10.00",
  yourCost: "4.00",
  affiliateSalePrice: "15.00",
  imageUrl: null,
};

/** What checkout actually charges for one unit: quote, then a shipped submit. */
async function chargedUnitPriceCents(): Promise<number> {
  const quote = await hardwareRouter.createCaller(ctx()).quote({
    items: [{ vendorProductId: 77, qty: 1 }],
    affiliateSlug: "firstclass",
    containsKitchenMerchandise: false,
    deliveryAddress: ADDRESS,
  });
  expect(quote.available).toBe(true);
  await ordersRouter.createCaller(ctx()).createRequest({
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
    hardwareFreightQuoteToken: quote.quoteToken ?? undefined,
    lineItems: [{
      cabinetId: null, masterCode: "HW-1", description: "Pull", qty: 1, unitPrice: 0.01, linePrice: 0.01,
      styleId: null, productKind: "hardware" as const, vendorProductId: 77, matched: true,
    }],
  });
  const order = state.inserted.find((row) => Array.isArray(row.lineItems)) as
    { lineItems: Array<{ productKind?: string; unitPrice: number }> };
  return Math.round(order.lineItems.find((line) => line.productKind === "hardware")!.unitPrice * 100);
}

async function catalogPrices(affiliateSlug?: string) {
  const caller = hardwareRouter.createCaller(ctx());
  const list = await caller.list({ affiliateSlug, limit: 24, offset: 0 });
  const configurations = await caller.listConfigurations({ affiliateSlug, limit: 24, offset: 0 });
  const selected = await caller.selected({ vendorProductId: 77, affiliateSlug } as never);
  return { list, configurations, selected };
}

describe("hardware catalog shows the price checkout charges", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-freight-quotes";
    state.inserted = [];
    state.hardwareRows = [{ ...pull }];
    state.hardwareMarkups = [];
    installDb();
  });

  it("an affiliate store with a hardware sale price shows the sale price everywhere", async () => {
    const { list, configurations, selected } = await catalogPrices("firstclass");
    expect(list.items[0]?.unitPriceCents).toBe(1500);
    expect(JSON.stringify(configurations.items)).toContain('"unitPriceCents":1500');
    expect(selected?.unitPriceCents).toBe(1500);
    // The old catalog showed list + 25% store markup.
    expect(list.items[0]?.unitPriceCents).not.toBe(hardwareRetailCents("10.00", 2500));
    expect(await chargedUnitPriceCents()).toBe(1500);
  });

  it("a category affiliate markup shows the price checkout charges", async () => {
    state.hardwareRows = [{ ...pull, affiliateSalePrice: null }];
    state.hardwareMarkups = [{ category: "Pulls", affiliateMarkupBps: 13333 }];
    const { list, selected } = await catalogPrices("firstclass");
    const charged = await chargedUnitPriceCents();
    expect(list.items[0]?.unitPriceCents).toBe(charged);
    expect(selected?.unitPriceCents).toBe(charged);
    expect(charged).not.toBe(hardwareRetailCents("10.00", 2500));
  });

  it("the main store still shows list price", async () => {
    const { list, selected } = await catalogPrices(undefined);
    expect(list.items[0]?.unitPriceCents).toBe(hardwareRetailCents("10.00", 0));
    expect(selected?.unitPriceCents).toBe(hardwareRetailCents("10.00", 0));
  });

  it("never sends cost or the internal pricing fields to the browser", async () => {
    const { list, configurations, selected } = await catalogPrices("firstclass");
    const body = JSON.stringify({ list, configurations, selected });
    expect(body).not.toMatch(/yourCost|pricingCost|pricingSalePrice|pricingCategory|"4\.00"/);
  });
});
