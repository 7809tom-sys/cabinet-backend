import { beforeEach, describe, expect, it, vi } from "vitest";
import { affiliates, coupons } from "../../drizzle/schema";
import { memoryStore, type Row } from "../lib/__testDb";

const state = vi.hoisted(() => ({
  tables: new Map<unknown, Row[]>(),
}));

vi.mock("../db", () => ({
  getDb: async () => memoryStore(state.tables),
}));

import { couponsRouter } from "./coupons";

function adminCaller() {
  return couponsRouter.createCaller({
    user: { id: 1, role: "admin", email: "owner@example.test", openId: "owner" },
    req: { headers: {} },
    res: {},
  } as never);
}

function customerCaller() {
  return couponsRouter.createCaller({
    user: { id: 2, role: "user", email: "buyer@example.test", openId: "buyer" },
    req: { headers: {} },
    res: {},
  } as never);
}

beforeEach(() => {
  state.tables = new Map<unknown, Row[]>([
    [coupons, []],
    [affiliates, [{
      id: 7,
      storeName: "Oak & Iron",
      slug: "oak-and-iron",
      email: "owner@oak.test",
      referralCode: "OAK",
      status: "active",
      storefrontEnabled: true,
      userId: 3,
    }]],
  ]);
});

describe("coupons router", () => {
  it("creates a coupon, lists it, and validates its exact discount", async () => {
    const admin = adminCaller();
    const created = await admin.adminCreate({
      code: "welcome10",
      label: "Welcome 10% off",
      discountType: "percent",
      percentOff: 10,
      minSubtotalCents: 0,
      active: true,
    });
    expect(created).toMatchObject({
      code: "WELCOME10",
      discountType: "percent",
      discountBps: 1000,
      discountCents: 0,
      active: true,
      status: "active",
      valueLabel: "10% off",
    });

    const list = await admin.adminList();
    expect(list).toHaveLength(1);
    expect(list[0].code).toBe("WELCOME10");

    const result = await admin.validate({ code: " welcome10 ", subtotalCents: 10000 });
    expect(result).toMatchObject({
      valid: true,
      code: "WELCOME10",
      amountOffCents: 1000,
      discountType: "percent",
    });
  });

  it("enforces the minimum and the store scope", async () => {
    const admin = adminCaller();
    await admin.adminCreate({
      code: "SAVE25",
      discountType: "fixed_amount",
      amountOffCents: 2500,
      minSubtotalCents: 15000,
      affiliateId: 7,
      active: true,
    });

    expect(await admin.validate({ code: "SAVE25", subtotalCents: 14999, storeScope: "oak-and-iron" }))
      .toMatchObject({ valid: false, reason: "minimum_not_met" });
    expect(await admin.validate({ code: "SAVE25", subtotalCents: 20000 }))
      .toMatchObject({ valid: false, reason: "wrong_store" });
    expect(await admin.validate({ code: "SAVE25", subtotalCents: 20000, storeScope: "oak-and-iron" }))
      .toMatchObject({ valid: true, amountOffCents: 2500 });
  });

  it("deactivates, updates, and deletes a code", async () => {
    const admin = adminCaller();
    const created = await admin.adminCreate({
      code: "SPRING",
      discountType: "percent",
      percentOff: 15,
      active: true,
    });
    const paused = await admin.adminUpdate({ id: created.id, active: false });
    expect(paused.active).toBe(false);
    expect(await admin.validate({ code: "SPRING", subtotalCents: 10000 }))
      .toMatchObject({ valid: false, reason: "inactive" });

    const renamed = await admin.adminUpdate({ id: created.id, code: "spring-sale", active: true });
    expect(renamed.code).toBe("SPRING-SALE");
    expect(await admin.validate({ code: "SPRING", subtotalCents: 10000 }))
      .toMatchObject({ valid: false, reason: "invalid_code" });

    await admin.adminDelete({ id: created.id });
    expect(await admin.adminList()).toHaveLength(0);
  });

  it("keeps coupon management admin-only", async () => {
    const customer = customerCaller();
    await expect(customer.adminList()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(customer.adminCreate({
      code: "NOPE",
      discountType: "percent",
      percentOff: 5,
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses duplicate codes and invalid values", async () => {
    const admin = adminCaller();
    await admin.adminCreate({ code: "ONCE", discountType: "percent", percentOff: 5 });
    await expect(admin.adminCreate({ code: "once", discountType: "percent", percentOff: 5 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(admin.adminCreate({ code: "BAD", discountType: "percent", percentOff: 101 }))
      .rejects.toBeTruthy();
    await expect(admin.adminCreate({ code: "BAD2", discountType: "fixed_amount" }))
      .rejects.toBeTruthy();
  });
});
