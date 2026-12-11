import { beforeEach, describe, expect, it, vi } from "vitest";
import { affiliateInstallationEstimates, affiliates } from "../drizzle/schema";
import { customerInstallationDocument } from "./lib/installationCustomerDocument";

/**
 * The homeowner's installation document (public share link) shows prices only:
 * no markup, no unit rates, no internal ids or links.
 */
const { getDbMock } = vi.hoisted(() => ({ getDbMock: vi.fn() }));
vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./lib/affiliateFeaturePublish", () => ({ guardAffiliateFeature: vi.fn(async () => undefined) }));

import { installationEstimatesRouter } from "./routers/installationEstimates";

const stored = {
  id: 41,
  affiliateId: 7,
  contractorUserId: 99,
  orderRequestId: 1200,
  kitchenDesignId: 555,
  crmDealId: 88,
  customerName: "Pat Homeowner",
  customerEmail: "pat@example.com",
  customerPhone: "5555550100",
  shareToken: "a".repeat(32),
  status: "shared",
  roomType: "Kitchen",
  cabinetBreakdown: { base: 6, wall: 5, tall: 1, total: 12 },
  lineItems: [
    { description: "Cabinet Installation", quantity: 12, unitCost: 85, costType: "labor", lineTotal: 1020 },
    { description: "Crown Molding", quantity: 30.5, unitCost: 6, costType: "labor", lineTotal: 183 },
    { description: "Fillers", quantity: 3, unitCost: 0.33, costType: "material", lineTotal: 0.99 },
  ],
  subtotal: "1203.99",
  markupPercent: "17.50",
  markupAmount: "210.70",
  taxAmount: "0.00",
  totalAmount: "1414.69",
  notes: "Install week of Jan 12.",
  createdAt: new Date("2026-12-01T00:00:00Z"),
  updatedAt: new Date("2026-12-02T00:00:00Z"),
};

const INTERNAL_KEYS = ["markupPercent", "markupAmount", "unitCost", "id", "affiliateId", "contractorUserId", "kitchenDesignId", "crmDealId", "shareToken", "customerPhone", "notes"];
const PRIVATE_NOTE = "PRIVATE: homeowner haggles, quote high, gate code 4417";

function allKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => allKeys(item, keys));
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      keys.add(key);
      allKeys(child, keys);
    }
  }
  return keys;
}

describe("customerInstallationDocument", () => {
  it("folds the markup into the lines so they still add up to what the homeowner pays", () => {
    const doc = customerInstallationDocument(stored);
    const lineSum = Math.round(doc.lineItems.reduce((sum, line) => sum + line.lineTotal * 100, 0));
    expect(lineSum).toBe(141469);
    expect(doc.subtotal).toBe(1414.69);
    expect(doc.totalAmount).toBe(1414.69);
    expect(doc.lineItems.map((line) => line.description)).toEqual(["Cabinet Installation", "Crown Molding", "Fillers"]);
    expect(doc.lineItems[1].quantity).toBe(30.5);
  });

  it("leaves lines unchanged when there is no markup", () => {
    const doc = customerInstallationDocument({ ...stored, markupAmount: "0.00", totalAmount: "1203.99" });
    expect(doc.lineItems.map((line) => line.lineTotal)).toEqual([1020, 183, 0.99]);
    expect(doc.subtotal).toBe(1203.99);
  });

  it("never includes markup, unit rates or internal ids", () => {
    const keys = allKeys(customerInstallationDocument(stored));
    for (const key of INTERNAL_KEYS) expect(keys.has(key), key).toBe(false);
  });

  it("keeps tax separate: lines + tax = total", () => {
    const doc = customerInstallationDocument({ ...stored, taxAmount: "50.00", totalAmount: "1464.69" });
    expect(doc.subtotal + doc.taxAmount).toBeCloseTo(doc.totalAmount, 2);
  });
});

describe("installationEstimates.customerDocument (public link)", () => {
  beforeEach(() => {
    getDbMock.mockResolvedValue({
      select: () => ({
        from: (table: unknown) => {
          const rows = table === affiliateInstallationEstimates
            ? [stored]
            : table === affiliates
              ? [{ storeName: "First Class", logoUrl: null, primaryColor: null, publicEmail: null, publicPhone: null }]
              : [];
          const chain: any = { where: () => chain, limit: async () => rows };
          return chain;
        },
      }),
    });
  });

  it("gives a signed-out homeowner prices only, with nothing internal", async () => {
    const caller = installationEstimatesRouter.createCaller({ user: null, req: { headers: {} } } as any);
    const result = await caller.customerDocument({ token: "a".repeat(32) });
    const keys = allKeys(result.estimate);
    for (const key of INTERNAL_KEYS) expect(keys.has(key), key).toBe(false);
    expect(result.estimate.totalAmount).toBe(1414.69);
    expect(result.estimate.subtotal).toBe(1414.69);
    expect(JSON.stringify(result)).not.toContain("17.5");
    expect(JSON.stringify(result)).not.toContain("210.7");
  });

  it("never sends a contractor's note to the homeowner (private by default)", async () => {
    getDbMock.mockResolvedValue({
      select: () => ({
        from: (table: unknown) => {
          const rows = table === affiliateInstallationEstimates ? [{ ...stored, notes: PRIVATE_NOTE }] : [];
          const chain: any = { where: () => chain, limit: async () => rows };
          return chain;
        },
      }),
    });
    for (const user of [null, { id: 5, role: "user", email: "pat@example.com" }]) {
      const caller = installationEstimatesRouter.createCaller({ user, req: { headers: {} } } as any);
      const result = await caller.customerDocument({ token: "a".repeat(32) });
      expect(JSON.stringify(result)).not.toContain("gate code");
      expect(JSON.stringify(result)).not.toContain(PRIVATE_NOTE);
      expect(allKeys(result.estimate).has("notes")).toBe(false);
    }
  });

  it("gives a signed-in homeowner the same trimmed document", async () => {
    const caller = installationEstimatesRouter.createCaller({ user: { id: 5, role: "user", email: "pat@example.com" }, req: { headers: {} } } as any);
    const result = await caller.customerDocument({ token: "a".repeat(32) });
    for (const key of INTERNAL_KEYS) expect(allKeys(result.estimate).has(key), key).toBe(false);
  });
});
