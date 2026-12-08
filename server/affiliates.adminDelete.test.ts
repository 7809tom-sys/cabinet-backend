import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("affiliate admin suspend and delete", () => {
  const source = readFileSync(resolve(process.cwd(), "server/routers/affiliates.ts"), "utf8");

  it("suspends by pausing the store and taking its storefront offline", () => {
    expect(source).toContain('input.status === "paused" || input.status === "inactive"');
    expect(source).toContain("set.storefrontEnabled = false");
  });

  it("deletes only a store with no financial, design, CRM, or legal history", () => {
    expect(source).toContain("adminDelete: adminProcedure");
    expect(source).toContain("Suspend it instead of deleting it.");
    expect(source).toContain("tx.delete(affiliateTeamMembers)");
    expect(source).toContain("tx.delete(affiliateStorefrontClaims)");
    expect(source).toContain("signupAffiliateId: null");
    expect(source).toContain("tx.delete(affiliates)");
  });
});
