import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (relative: string) => readFileSync(resolve(process.cwd(), relative), "utf8");

describe("affiliate storefront opening", () => {
  it("creates a self-serve store offline and opens it from the first membership payment", () => {
    const provisioning = source("server/lib/affiliateSignupProvisioning.ts");
    expect(provisioning).toContain("storefrontEnabled: false");

    const billing = source("server/lib/affiliateMembershipBilling.ts");
    expect(billing).toContain('enableStorefront: !snapshotBefore || effectiveMembershipStatus(snapshotBefore, Date.now()) !== "active"');
    expect(billing).toContain("...(input.enableStorefront ? { storefrontEnabled: true } : {})");
  });

  it("does not let an unpaid owner publish the storefront from the dashboard", () => {
    const affiliates = source("server/routers/affiliates.ts");
    expect(affiliates).toContain("fields.storefrontEnabled === true && ctx.user.role !== \"admin\"");
    expect(affiliates).toContain("Your storefront opens after your affiliate membership is paid.");
    expect(affiliates).toContain("effectiveMembershipStatus(membership, Date.now())");
  });
});
