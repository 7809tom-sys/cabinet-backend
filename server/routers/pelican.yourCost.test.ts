import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { getTableName } from "drizzle-orm";
import type { OrderLineItem } from "../../drizzle/schema";
import { computeSellPrice, pelicanYourCostForListSave } from "./pelican";
import { pelicanCatalogCostCents, withDistributorCostSnapshots } from "../lib/orderCostSnapshot";
import { currentSurfaceHomeownerPrice, priceShopMarginUnitCost } from "./priceShop";

const { getDbMock, state } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  state: {
    products: [] as Array<Record<string, unknown>>,
    markups: [] as Array<{ category: string; markupBps: number }>,
    inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
    updates: [] as Array<Record<string, unknown>>,
    nextId: 1,
  },
}));

vi.mock("../db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../db")>();
  return { ...actual, getDb: getDbMock };
});

import { appRouter } from "../routers";

const admin = {
  id: 1,
  openId: "test-admin",
  name: "Test Admin",
  email: "admin@example.com",
  role: "admin",
  distributorId: null,
  approvedVendorLineId: null,
};

const mosaic = {
  category: "Tile & Mosaic" as const,
  subCategory: "Mosaic",
  name: "Hex Glass Mosaic",
};

function caller() {
  return appRouter.createCaller({
    user: admin,
    req: { protocol: "https", headers: {} },
    res: { clearCookie() {} },
  } as never);
}

function rowsFor(table: unknown): unknown[] {
  const name = getTableName(table as Parameters<typeof getTableName>[0]);
  if (name === "pelican_products") return state.products.map((row) => ({ ...row }));
  if (name === "pelican_category_markups") return state.markups.map((row) => ({ ...row }));
  return [];
}

function query(rows: unknown[]) {
  const builder = {
    where() { return builder; },
    orderBy() { return builder; },
    groupBy() { return builder; },
    offset() { return builder; },
    limit() { return builder; },
    then(resolve: (value: unknown[]) => unknown, reject?: (reason: unknown) => unknown) {
      return Promise.resolve(rows).then(resolve, reject);
    },
  };
  return builder;
}

beforeEach(() => {
  state.products = [];
  state.markups = [];
  state.inserts = [];
  state.updates = [];
  state.nextId = 1;
  getDbMock.mockReset();
  getDbMock.mockResolvedValue({
    select: () => ({
      from(table: unknown) {
        return query(rowsFor(table));
      },
    }),
    insert: (table: unknown) => ({
      values: async (row: Record<string, unknown>) => {
        const name = getTableName(table as Parameters<typeof getTableName>[0]);
        const id = state.nextId++;
        state.inserts.push({ table: name, row });
        if (name === "pelican_products") {
          state.products.push({ id, ...row });
        }
        return [{ insertId: id }];
      },
    }),
    update: () => ({
      set: (patch: Record<string, unknown>) => ({
        where: async () => {
          state.updates.push(patch);
          return [];
        },
      }),
    }),
  });
});

const markups = { Flooring: 6500, "Tile & Mosaic": 5500 };

describe("pelican yourCost on save", () => {
  it("fills an empty cost from a positive list price", () => {
    expect(pelicanYourCostForListSave({
      listPriceSaved: true,
      savedListPrice: "12.50",
      explicitYourCost: undefined,
      existingYourCost: null,
    })).toBe("12.50");
    expect(pelicanYourCostForListSave({
      listPriceSaved: true,
      savedListPrice: "12.50",
      explicitYourCost: undefined,
      existingYourCost: "0.00",
    })).toBe("12.50");
  });

  it("keeps a positive cost when only the list price is saved", () => {
    expect(pelicanYourCostForListSave({
      listPriceSaved: true,
      savedListPrice: "12.50",
      explicitYourCost: undefined,
      existingYourCost: "8.00",
    })).toBeUndefined();
  });

  it("lets an explicit cost win, including zero and null", () => {
    expect(pelicanYourCostForListSave({
      listPriceSaved: true,
      savedListPrice: "12.50",
      explicitYourCost: "9.00",
      existingYourCost: null,
    })).toBe("9.00");
    expect(pelicanYourCostForListSave({
      listPriceSaved: true,
      savedListPrice: "12.50",
      explicitYourCost: "0",
      existingYourCost: null,
    })).toBe("0");
    expect(pelicanYourCostForListSave({
      listPriceSaved: true,
      savedListPrice: "12.50",
      explicitYourCost: null,
      existingYourCost: "8.00",
    })).toBeNull();
  });

  it("does not change sell price when an empty cost is filled from the list", () => {
    const empty = { category: "Flooring", yourCost: null, listPrice: "12.50" };
    const zero = { category: "Flooring", yourCost: "0.00", listPrice: "12.50" };
    const filled = { category: "Flooring", yourCost: "12.50", listPrice: "12.50" };
    const kept = { category: "Flooring", yourCost: "8.00", listPrice: "12.50" };
    expect(computeSellPrice(empty, markups)).toBe(20.63);
    expect(computeSellPrice(filled, markups)).toBe(computeSellPrice(empty, markups));
    expect(computeSellPrice(zero, markups)).toBe(computeSellPrice(empty, markups));
    expect(computeSellPrice(kept, markups)).toBe(13.2);
    expect(computeSellPrice({ ...kept, yourCost: "8.00", listPrice: "99.00" }, markups)).toBe(13.2);
  });

  it("writes yourCost = listPrice when setPricing saves a list and cost is empty", async () => {
    state.products = [{ id: 4, listPrice: null, yourCost: null }];
    const result = await caller().pelican.setPricing({ id: 4, listPrice: 12.5 });
    expect(result).toEqual({ success: true, unpublished: false });
    expect(state.updates).toEqual([{ listPrice: "12.5", yourCost: "12.5" }]);
  });

  it("does not overwrite a positive yourCost when setPricing saves only the list", async () => {
    state.products = [{ id: 4, listPrice: "10.00", yourCost: "8.00" }];
    await caller().pelican.setPricing({ id: 4, listPrice: 12.5 });
    expect(state.updates).toEqual([{ listPrice: "12.5" }]);
  });

  it("stores the explicit cost from the same setPricing save", async () => {
    state.products = [{ id: 4, listPrice: null, yourCost: null }];
    await caller().pelican.setPricing({ id: 4, listPrice: 12.5, yourCost: 9 });
    expect(state.updates).toEqual([{ listPrice: "12.5", yourCost: "9" }]);

    state.updates.length = 0;
    state.products = [{ id: 4, listPrice: "12.50", yourCost: "8.00" }];
    await caller().pelican.setPricing({ id: 4, listPrice: 12.5, yourCost: 0 });
    expect(state.updates[0]?.yourCost).toBe("0");
  });

  it("fills yourCost on create when listPrice is positive and no cost is sent", async () => {
    const result = await caller().pelican.createProduct({ ...mosaic, listPrice: 20 });
    expect(result.sellPrice).toBe(31);
    expect(result.markupBps).toBe(5500);
    expect(state.inserts[0]?.row.listPrice).toBe("20.00");
    expect(state.inserts[0]?.row.yourCost).toBe("20.00");
  });

  it("keeps an explicit create cost instead of copying the list price", async () => {
    const result = await caller().pelican.createProduct({ ...mosaic, listPrice: 20, yourCost: 9 });
    expect(state.inserts[0]?.row.yourCost).toBe("9.00");
    expect(state.inserts[0]?.row.listPrice).toBe("20.00");
    expect(result.sellPrice).toBe(13.95);
  });

  it("leaves yourCost null on create when there is no positive list price", async () => {
    const result = await caller().pelican.createProduct({ ...mosaic, msrp: 80 });
    expect(state.inserts[0]?.row.listPrice).toBeNull();
    expect(state.inserts[0]?.row.yourCost).toBeNull();
    expect(result.sellPrice).toBeNull();
  });

  it("does not copy list price over an explicit cost on updateProduct", async () => {
    state.products = [{ id: 4, listPrice: "12.50", yourCost: "8.00" }];
    await caller().pelican.updateProduct({
      id: 4,
      name: "Hex Glass Mosaic",
      description: "glass",
      yourCost: null,
      retailPrice: null,
    });
    expect(state.updates[0]?.yourCost).toBeNull();
    expect(state.updates[0]).not.toHaveProperty("listPrice");
  });
});

function surfaceLine(overrides: Partial<OrderLineItem> = {}): OrderLineItem {
  return {
    cabinetId: null,
    masterCode: "PL-1",
    description: "Quartz",
    qty: 1,
    unitPrice: 20.63,
    linePrice: 20.63,
    matched: true,
    productKind: "surface",
    pelicanProductId: 5,
    ...overrides,
  };
}

function pelicanDb(rows: Array<Record<string, unknown>>) {
  return {
    select: () => ({
      from: () => ({
        where: async () => rows,
      }),
    }),
  };
}

describe("pelican cost fallback for orders and price shop", () => {
  const flooring = new Map([["Flooring", 6500]]);

  it("snapshots list price when pelican yourCost is empty or zero", async () => {
    const empty = await withDistributorCostSnapshots(
      pelicanDb([{ id: 5, pelicanCode: "PL-1", yourCost: null, listPrice: "12.50" }]) as never,
      [surfaceLine()],
    );
    expect(empty[0]?.unitDistributorCost).toBe(12.5);
    expect(empty[0]?.distributorSku).toBe("PL-1");

    const zero = await withDistributorCostSnapshots(
      pelicanDb([{ id: 5, pelicanCode: "PL-1", yourCost: "0.00", listPrice: "12.50" }]) as never,
      [surfaceLine()],
    );
    expect(zero[0]?.unitDistributorCost).toBe(12.5);
    expect(pelicanCatalogCostCents({ yourCost: null, listPrice: "12.50" })).toBe(1250);
    expect(pelicanCatalogCostCents({ yourCost: "0.00", listPrice: "12.50" })).toBe(1250);
  });

  it("snapshots a positive pelican cost ahead of the list price", async () => {
    const [line] = await withDistributorCostSnapshots(
      pelicanDb([{ id: 5, pelicanCode: "PL-1", yourCost: "8.00", listPrice: "12.50" }]) as never,
      [surfaceLine()],
    );
    expect(line?.unitDistributorCost).toBe(8);
    expect(pelicanCatalogCostCents({ yourCost: "8.00", listPrice: "12.50" })).toBe(800);
  });

  it("leaves the snapshot empty when pelican cost and list are both missing", async () => {
    const [line] = await withDistributorCostSnapshots(
      pelicanDb([{ id: 5, pelicanCode: "PL-1", yourCost: null, listPrice: null }]) as never,
      [surfaceLine()],
    );
    expect(line?.unitDistributorCost).toBeUndefined();
    expect(pelicanCatalogCostCents({ yourCost: null, listPrice: null })).toBeNull();
    expect(pelicanCatalogCostCents(null)).toBeNull();
  });

  it("uses list price for price-shop margin only when pelican cost is not positive", () => {
    expect(priceShopMarginUnitCost({ yourCost: null, listPrice: "12.50" })).toBe(12.5);
    expect(priceShopMarginUnitCost({ yourCost: "0.00", listPrice: "12.50" })).toBe(12.5);
    expect(priceShopMarginUnitCost({ yourCost: "8.00", listPrice: "12.50" })).toBe(8);
    expect(priceShopMarginUnitCost({ yourCost: null, listPrice: null })).toBeNull();
  });

  it("prices a pelican bundle from the same cost-or-list base the catalog uses", () => {
    const cases = [
      { yourCost: null, listPrice: "12.50" },
      { yourCost: "0.00", listPrice: "12.50" },
      { yourCost: "8.00", listPrice: "12.50" },
    ];
    for (const product of cases) {
      const row = { category: "Flooring", ...product };
      expect(currentSurfaceHomeownerPrice(row, flooring)).toBe(computeSellPrice(row, markups));
    }
    expect(currentSurfaceHomeownerPrice({ category: "Flooring", yourCost: null, listPrice: "12.50" }, flooring)).toBe(20.63);
    expect(currentSurfaceHomeownerPrice({ category: "Flooring", yourCost: "8.00", listPrice: "12.50" }, flooring)).toBe(13.2);
  });
});

describe("pelican yourCost backfill sql", () => {
  const sql = readFileSync(new URL("../../docs/sql/0301_pelican_yourcost_backfill.tidb.sql", import.meta.url), "utf8");

  it("targets cabinet_dealz and fills only empty costs from a positive list price", () => {
    expect(sql).toContain("USE cabinet_dealz;");
    expect(sql.indexOf("SELECT `id`, `pelicanCode`, `listPrice`, `yourCost`")).toBeLessThan(sql.indexOf("UPDATE `pelican_products`"));
    expect(sql).toContain("SET `yourCost` = `listPrice`");
    expect(sql).toContain("WHERE `listPrice` > 0 AND (`yourCost` IS NULL OR `yourCost` <= 0)");
    expect(sql.indexOf("UPDATE `pelican_products`")).toBeLessThan(sql.indexOf("SELECT COUNT(*)"));
    expect(sql).toContain("`rowsStillMissingCost`");
  });
});
