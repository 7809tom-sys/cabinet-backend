import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { countertopQuoteFabShops, countertopQuotes } from "../drizzle/schema";
import { appRouter } from "./routers";
import { getDb } from "./db";
import type { TrpcContext } from "./_core/context";
import { armTestDatabase, openGuardedTestDatabase, shouldRunDatabaseTest } from "./testDatabaseGuard";

armTestDatabase();

function publicCtx(): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
  };
}

function userCtx(role: "user" | "admin"): TrpcContext {
  return {
    user: { id: 1, openId: "o1", name: "T", email: "t@x.com", role } as TrpcContext["user"],
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
  };
}

describe.skipIf(!shouldRunDatabaseTest())("countertop quote requests", () => {
  beforeAll(async () => {
    await openGuardedTestDatabase();
  });

  it("accepts a public quote request and stores it", async () => {
    const caller = appRouter.createCaller(publicCtx());
    let quoteId = 0;
    try {
      const res = await caller.design.requestCountertopQuote({
        contactEmail: "buyer@example.com",
        squareFeet: 32.5,
        linearFeet: 18,
        hasIsland: true,
        zip: "75201",
        jobSiteAddress: { line1: "1200 Main St", city: "Dallas", state: "TX", zip: "75201" },
        notes: "vitest countertop request",
      });
      quoteId = res.id;
      expect(quoteId).toBeGreaterThan(0);
    } finally {
      const db = await getDb();
      if (db && quoteId) {
        await db.delete(countertopQuoteFabShops).where(eq(countertopQuoteFabShops.quoteId, quoteId)).catch(() => undefined);
        await db.delete(countertopQuotes).where(eq(countertopQuotes.id, quoteId));
      }
    }
  });

  it("refuses a request without a delivery address", async () => {
    const caller = appRouter.createCaller(publicCtx());
    await expect(
      caller.design.requestCountertopQuote({
        contactEmail: "buyer@example.com",
        squareFeet: 10,
        linearFeet: 5,
      } as Parameters<typeof caller.design.requestCountertopQuote>[0])
    ).rejects.toThrow();
  });

  it("rejects an invalid email", async () => {
    const caller = appRouter.createCaller(publicCtx());
    await expect(
      caller.design.requestCountertopQuote({
        contactEmail: "not-an-email",
        squareFeet: 10,
        linearFeet: 5,
        deliveryAddress: { line1: "1200 Main St", city: "Dallas", state: "TX", zip: "75201" },
      })
    ).rejects.toThrow();
  });

  it("only admins can list quotes", async () => {
    const userCaller = appRouter.createCaller(userCtx("user"));
    await expect(userCaller.design.listCountertopQuotes()).rejects.toThrow();

    const adminCaller = appRouter.createCaller(userCtx("admin"));
    const list = await adminCaller.design.listCountertopQuotes();
    expect(Array.isArray(list)).toBe(true);
  });
});
