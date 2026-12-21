import { afterEach, describe, expect, it } from "vitest";
import { autoDesignCreditEnabled, findAutoDesignCredit, pickCreditPurchase } from "./autoDesignCredit";

const paid = { id: 1, amountCents: 999, createdAt: new Date("2026-01-01T00:00:00Z") };
const day = (n: number) => new Date(paid.createdAt.getTime() + n * 86_400_000);

afterEach(() => { delete process.env.AUTO_DESIGN_ORDER_CREDIT; });

describe("Auto Design credit", () => {
  it("needs a kitchen design from payment day through day 90", () => {
    expect(pickCreditPurchase([paid], [day(0)])).toBe(paid);
    expect(pickCreditPurchase([paid], [day(90)])).toBe(paid);
    expect(pickCreditPurchase([paid], [day(91)])).toBeNull();
    expect(pickCreditPurchase([paid], [day(-1)])).toBeNull();
    expect(pickCreditPurchase([paid], [])).toBeNull();
  });

  it("is off by default and does not touch the database", async () => {
    expect(autoDesignCreditEnabled()).toBe(false);
    expect(await findAutoDesignCredit({} as never, 1, 100_000)).toBeNull();
  });

  it("never blocks an order when the lookup fails", async () => {
    process.env.AUTO_DESIGN_ORDER_CREDIT = "on";
    expect(await findAutoDesignCredit({} as never, 1, 100_000)).toBeNull();
  });
});
