/**
 * A quote created from an order starts at 0 sq ft, which blocked the header's
 * slab count and the invoice line. setCountertopQuoteMeasurements saves the
 * design's (or hand-entered) footage: admin-only, and only inside the
 * request's store.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { affiliates, countertopQuotes } from "../drizzle/schema";
import { designRouter } from "./routers/design";
import { memoryStore, type Row } from "./lib/__testDb";

const { getDbMock } = vi.hoisted(() => ({ getDbMock: vi.fn() }));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./lib/affiliateAccess", () => ({ resolveAffiliateAccess: async () => null }));

const STORE_A = { id: 7, slug: "store-a", storeName: "Store A", status: "active", referralCode: "STOREA" };
const STORE_B = { id: 9, slug: "store-b", storeName: "Store B", status: "active", referralCode: "STOREB" };

let tables: Map<unknown, Row[]>;

beforeEach(() => {
  tables = new Map<unknown, Row[]>([
    [affiliates, [STORE_A, STORE_B]],
    [countertopQuotes, [
      { id: 1, affiliateId: 7, squareFeet: "0.00", linearFeet: "0.00", status: "new", sourceType: "order" },
      { id: 2, affiliateId: 9, squareFeet: "0.00", linearFeet: "0.00", status: "new", sourceType: "order" },
    ]],
  ]);
  getDbMock.mockResolvedValue(memoryStore(tables));
});

function ctx(host: string, role: string | null) {
  return {
    user: role ? { id: 1, openId: "u-1", name: "Admin", email: "admin@example.test", role } : null,
    req: { protocol: "https", headers: { host } } as never,
    res: {} as never,
  } as never;
}

const quote = (id: number) => (tables.get(countertopQuotes) ?? []).find((row) => row.id === id);

describe("setCountertopQuoteMeasurements", () => {
  it("saves the design's footage on an order quote that started at 0 sq ft", async () => {
    const onA = designRouter.createCaller(ctx("store-a.cabinetdealz.com", "admin"));
    const result = await onA.setCountertopQuoteMeasurements({ id: 1, squareFeet: 52.3, linearFeet: 24.75, source: "design" });
    expect(result).toEqual({
      id: 1,
      source: "design",
      before: { squareFeet: 0, linearFeet: 0 },
      after: { squareFeet: 52.3, linearFeet: 24.75 },
    });
    expect(quote(1)).toMatchObject({ squareFeet: "52.30", linearFeet: "24.75" });
  });

  it("changes only the two measurements", async () => {
    const onA = designRouter.createCaller(ctx("store-a.cabinetdealz.com", "admin"));
    await onA.setCountertopQuoteMeasurements({ id: 1, squareFeet: 40, linearFeet: 20, source: "manual" });
    expect(quote(1)).toMatchObject({ status: "new", sourceType: "order", affiliateId: 7 });
  });

  it("refuses another store's quote and leaves it unchanged", async () => {
    const onB = designRouter.createCaller(ctx("store-b.cabinetdealz.com", "admin"));
    await expect(onB.setCountertopQuoteMeasurements({ id: 1, squareFeet: 52.3, linearFeet: 24, source: "design" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(quote(1)).toMatchObject({ squareFeet: "0.00", linearFeet: "0.00" });
  });

  it("is admin-only", async () => {
    const asUser = designRouter.createCaller(ctx("store-a.cabinetdealz.com", "user"));
    await expect(asUser.setCountertopQuoteMeasurements({ id: 1, squareFeet: 10, linearFeet: 5, source: "manual" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    const signedOut = designRouter.createCaller(ctx("store-a.cabinetdealz.com", null));
    await expect(signedOut.setCountertopQuoteMeasurements({ id: 1, squareFeet: 10, linearFeet: 5, source: "manual" }))
      .rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(quote(1)).toMatchObject({ squareFeet: "0.00" });
  });

  it("rejects negative footage", async () => {
    const onA = designRouter.createCaller(ctx("store-a.cabinetdealz.com", "admin"));
    await expect(onA.setCountertopQuoteMeasurements({ id: 1, squareFeet: -1, linearFeet: 5, source: "manual" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
