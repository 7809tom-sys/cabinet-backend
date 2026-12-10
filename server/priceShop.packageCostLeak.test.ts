import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { withoutBundleCost } from "./routers/priceShop";

/**
 * getBundleDeal is public (any shopper opens a published Kitchen Package in the
 * designer) and returned the whole bundle_deals row, including yourCost, the
 * package's business cost. Cost must never reach a customer.
 */
const source = readFileSync(new URL("./routers/priceShop.ts", import.meta.url), "utf8");

function block(start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(from).toBeGreaterThan(-1);
  return to > from ? source.slice(from, to) : source.slice(from);
}

describe("public Kitchen Package reads carry no cost", () => {
  it("removes yourCost and keeps everything the designer needs", () => {
    const row = {
      id: 5,
      name: "Shaker White kitchen",
      yourCost: "6120.00",
      homeownerPrice: "9995.00",
      bomSnapshotTotal: "9995.00",
      designSnapshot: { placed: [], room: { width: 144, depth: 120 } },
      styleId: 330007,
      lockedDistributorId: null,
      isPublished: true,
    };
    const publicRow = withoutBundleCost(row);
    expect(publicRow).not.toHaveProperty("yourCost");
    expect(JSON.stringify(publicRow)).not.toContain("6120");
    expect(publicRow).toEqual({
      id: 5,
      name: "Shaker White kitchen",
      homeownerPrice: "9995.00",
      bomSnapshotTotal: "9995.00",
      designSnapshot: { placed: [], room: { width: 144, depth: 120 } },
      styleId: 330007,
      lockedDistributorId: null,
      isPublished: true,
    });
  });

  it("getBundleDeal strips cost before pricing or returning the row", () => {
    const read = block("getBundleDeal: publicProcedure", "\n  }),");
    expect(read).toContain("const row = withoutBundleCost(selected);");
    expect(read.indexOf("withoutBundleCost(selected)")).toBeLessThan(read.indexOf("withCurrentBundleHomeownerPrices"));
    // The raw database row is never returned.
    expect(read).not.toMatch(/return selected\b/);
  });

  it("the storefront package list never selects cost", () => {
    const list = block("listPublishedBundles: publicProcedure", "\n  }),");
    expect(list).not.toContain("yourCost");
  });
});
