/**
 * Countertop pool contract: the privacy boundary, the counts, cancellation and
 * the payment flow.
 *
 * Deterministic: the real router runs against in-memory rows. No database and
 * no network.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { countertopPoolJobs, countertopPools } from "../drizzle/schema";
import { memoryStore, type Row } from "./lib/__testDb";

const { getDbMock, accessMock } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  accessMock: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./lib/affiliateAccess", () => ({ resolveAffiliateAccess: accessMock }));

import { countertopPoolRouter } from "./routers/countertopPool";

const POOL_ID = 7;
const STORE_A = 11;
const STORE_B = 12;

const userA = { id: STORE_A, role: "user", email: "a@shop.test", openId: "a" };
const userB = { id: STORE_B, role: "user", email: "b@shop.test", openId: "b" };
const admin = { id: 1, role: "admin", email: "admin@example.com", openId: "admin" };

function caller(user: typeof userA | typeof admin) {
  return countertopPoolRouter.createCaller({ user, req: { headers: {} }, res: {} } as never);
}

function seed() {
  const tables = new Map<unknown, Row[]>([
    [
      countertopPools,
      [
        {
          id: POOL_ID,
          slug: "tampa-bay",
          name: "Tampa Bay",
          state: "FL",
          isActive: true,
          halfTruckSlabs: 20,
          fullTruckSlabs: 40,
          bufferSlabs: 42,
          status: "filling",
          targetWeek: null,
          confirmedDate: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    ],
    [countertopPoolJobs, []],
  ]);
  return memoryStore(tables);
}

beforeEach(() => {
  getDbMock.mockReset();
  accessMock.mockReset();
  accessMock.mockImplementation(async (_db: unknown, user: { id: number }) =>
    user.id === STORE_A
      ? { affiliateId: 101, isOwner: true }
      : user.id === STORE_B
        ? { affiliateId: 202, isOwner: true }
        : null,
  );
});

describe("countertop pool", () => {
  it("counts a signed job for the owning store and shows it in full", async () => {
    getDbMock.mockResolvedValue(seed());
    await caller(userA).addJob({ poolId: POOL_ID, customerName: "Alice Customer", zip: "33602" });

    const pool = await caller(userA).myPool({ poolId: POOL_ID });
    expect(pool.signed).toBe(1);
    expect(pool.remainingToHalf).toBe(19);
    expect(pool.yourJobs).toHaveLength(1);
    expect(pool.yourJobs[0]).toMatchObject({ customerName: "Alice Customer", zip: "33602", status: "signed" });
  });

  it("shows another store only the count, never the customer", async () => {
    getDbMock.mockResolvedValue(seed());
    await caller(userA).addJob({ poolId: POOL_ID, customerName: "Alice Customer", zip: "33602" });

    const pool = await caller(userB).myPool({ poolId: POOL_ID });
    expect(pool.signed).toBe(1);
    expect(pool.yourJobs).toHaveLength(0);
    expect(JSON.stringify(pool)).not.toContain("Alice Customer");
    expect(JSON.stringify(pool)).not.toContain("33602");
  });

  it("never exposes customer detail in the pool list", async () => {
    getDbMock.mockResolvedValue(seed());
    await caller(userA).addJob({ poolId: POOL_ID, customerName: "Alice Customer" });

    const pools = await caller(userB).listPools();
    expect(pools).toHaveLength(1);
    expect(pools[0]).toMatchObject({ slug: "tampa-bay", signed: 1, remainingToFull: 39 });
    expect(JSON.stringify(pools)).not.toContain("Alice Customer");
  });

  it("refuses a second copy of the same job", async () => {
    getDbMock.mockResolvedValue(seed());
    await caller(userA).addJob({ poolId: POOL_ID, customerName: "Alice Customer" });
    await expect(caller(userA).addJob({ poolId: POOL_ID, customerName: "Alice Customer" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("removes a cancelled job from every count", async () => {
    getDbMock.mockResolvedValue(seed());
    await caller(userA).addJob({ poolId: POOL_ID, customerName: "Alice Customer" });
    const before = await caller(userA).myPool({ poolId: POOL_ID });
    await caller(userA).cancelJob({ jobId: before.yourJobs[0]!.id });

    const after = await caller(userB).myPool({ poolId: POOL_ID });
    expect(after.signed).toBe(0);
    expect(after.remainingToHalf).toBe(20);
  });

  it("does not let another store cancel the job", async () => {
    getDbMock.mockResolvedValue(seed());
    await caller(userA).addJob({ poolId: POOL_ID, customerName: "Alice Customer" });
    const pool = await caller(userA).myPool({ poolId: POOL_ID });
    await expect(caller(userB).cancelJob({ jobId: pool.yourJobs[0]!.id })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("starts the five-business-day clock and marks the customer paid", async () => {
    getDbMock.mockResolvedValue(seed());
    await caller(userA).addJob({ poolId: POOL_ID, customerName: "Alice Customer" });

    await caller(admin).adminRequestPayment({ poolId: POOL_ID, targetWeek: "Week of March 2" });
    const requested = await caller(userA).myPool({ poolId: POOL_ID });
    expect(requested.status).toBe("payment");
    expect(requested.yourJobs[0]!.paymentDeadline).toBeInstanceOf(Date);
    expect((requested.yourJobs[0]!.paymentDeadline as Date).getTime()).toBeGreaterThan(Date.now());

    await caller(admin).adminMarkPaid({ jobId: requested.yourJobs[0]!.id, paid: true });
    const paid = await caller(userA).myPool({ poolId: POOL_ID });
    expect(paid.paid).toBe(1);
    expect(paid.signed).toBe(0);
    expect(paid.remainingToHalf).toBe(19);
  });
});
