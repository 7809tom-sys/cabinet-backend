import { describe, expect, it } from "vitest";
import type { DesignerAccess } from "../../drizzle/schema";
import { designerAccessView, loadPhoneFreeUsed } from "./designerAccess";

const row = { phoneHash: "h", freeDesignsUsed: 0, designCredits: 0, unlimitedUntil: null, planId: null, phoneLast4: "1234", phoneVerifiedAt: new Date() } as DesignerAccess;
const dbWithTotal = (used: string) => ({ select: () => ({ from: () => ({ where: async () => [{ used }] }) }) }) as never;

describe("one free allowance per phone", () => {
  it("a second account on the same phone sees the designs already used", async () => {
    const used = await loadPhoneFreeUsed(dbWithTotal("3"), row);
    expect(used).toBe(3);
    expect(designerAccessView(row, new Date(), used).designsRemaining).toBe(0);
  });

  it("keeps paid credits on the account that bought them", () => {
    expect(designerAccessView({ ...row, designCredits: 5 }, new Date(), 3).designsRemaining).toBe(5);
  });
});
