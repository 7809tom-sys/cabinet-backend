import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableName, type SQL, type Table } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import {
  hasSubmittedOrderSince,
  markShopperCartOrdered,
  recordCartReminderOrder,
  saveShopperCart,
  type CartReminderDb,
} from "./store";

type Call = { op: "select" | "update" | "insert"; table?: Table; where?: SQL; set?: Record<string, unknown> };

/** Records each query's table, WHERE and SET; select returns the given rows. */
function fakeDb(selectRows: unknown[] = [], options: { failUpdate?: unknown } = {}) {
  const calls: Call[] = [];
  const db = {
    select: () => {
      const call: Call = { op: "select" };
      calls.push(call);
      const query = {
        from: (table: Table) => { call.table = table; return query; },
        where: (where: SQL) => { call.where = where; return query; },
        limit: async () => selectRows,
      };
      return query;
    },
    update: (table: Table) => {
      const call: Call = { op: "update", table };
      calls.push(call);
      const query = {
        set: (values: Record<string, unknown>) => { call.set = values; return query; },
        where: (where: SQL) => {
          call.where = where;
          return options.failUpdate ? Promise.reject(options.failUpdate) : Promise.resolve([{ affectedRows: 1 }]);
        },
      };
      return query;
    },
    insert: (table: Table) => {
      const call: Call = { op: "insert", table };
      calls.push(call);
      return { values: async (values: Record<string, unknown>) => { call.set = values; } };
    },
  };
  return { db: db as unknown as CartReminderDb, calls };
}

function rendered(where: SQL | undefined) {
  if (!where) throw new Error("query has no WHERE");
  return new MySqlDialect().sqlToQuery(where);
}

describe("hasSubmittedOrderSince", () => {
  const since = new Date("2026-12-01T00:00:00Z");

  it("looks in order_requests, where site checkout saves orders, and leaves drafts out", async () => {
    const { db, calls } = fakeDb([{ id: 5 }]);
    await expect(hasSubmittedOrderSince(db, 10, since)).resolves.toBe(true);
    expect(getTableName(calls[0].table!)).toBe("order_requests");
    const { sql, params } = rendered(calls[0].where);
    expect(sql).toMatch(/`userId` = \?/);
    expect(sql).toMatch(/`createdAt` >= \?/);
    expect(sql).toMatch(/`status` <> \?/);
    expect(params).toContain(10);
    expect(params).toContain("draft");
  });

  it("is false when the shopper has no submitted order", async () => {
    const { db } = fakeDb([]);
    await expect(hasSubmittedOrderSince(db, 10, since)).resolves.toBe(false);
  });
});

describe("markShopperCartOrdered", () => {
  it("clears that store's saved cart but keeps its items and hash", async () => {
    const { db, calls } = fakeDb();
    await markShopperCartOrdered(db, 10, 7);
    expect(calls).toHaveLength(1);
    expect(getTableName(calls[0].table!)).toBe("cart_reminder_carts");
    expect(calls[0].set).toEqual({ status: "cleared", statusReason: "ordered" });
    const { params } = rendered(calls[0].where);
    expect(params).toEqual([10, "affiliate:7"]);
  });

  it("uses the house scope for a Old Guys Cabinetry order", async () => {
    const { db, calls } = fakeDb();
    await markShopperCartOrdered(db, 10, null);
    expect(rendered(calls[0].where).params).toEqual([10, "house"]);
  });

  it("the browser re-sending the same cart after the order does not reopen it", async () => {
    const items = [{ name: "Base cabinet B24", qty: 2, unitPrice: 210.5 }];
    // First sync saves the cart; capture the hash it stored.
    const first = fakeDb([]);
    await saveShopperCart(first.db, { userId: 10, email: "shopper@example.com", affiliateId: null, items });
    const stored = first.calls.find((call) => call.op === "insert")!.set!;
    // The order marks it cleared (items and hash kept), then the same cart comes back.
    const again = fakeDb([{ id: 1, email: "shopper@example.com", itemsHash: stored.itemsHash, status: "cleared" }]);
    await expect(saveShopperCart(again.db, { userId: 10, email: "shopper@example.com", affiliateId: null, items })).resolves.toBe("unchanged");
    expect(again.calls.filter((call) => call.op !== "select")).toEqual([]);
  });
});

describe("recordCartReminderOrder", () => {
  it("never throws, so it cannot break placing an order", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db } = fakeDb([], { failUpdate: new Error("connection reset") });
    await expect(recordCartReminderOrder(db, 10, null)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("is quiet when the cart reminder tables are not created yet", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const missing = Object.assign(new Error("Table 'cabinet_dealz.cart_reminder_carts' doesn't exist"), { code: "ER_NO_SUCH_TABLE", errno: 1146 });
    const { db } = fakeDb([], { failUpdate: missing });
    await expect(recordCartReminderOrder(db, 10, null)).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("is called by orders.createRequest for a signed-in shopper's submitted order, without waiting", () => {
    const source = readFileSync(join(__dirname, "..", "..", "routers", "orders.ts"), "utf8");
    expect(source).toContain("if (input.submit && ctx.user) void recordCartReminderOrder(db, ctx.user.id, affiliateId);");
  });
});
