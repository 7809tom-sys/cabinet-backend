import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The consumer allowance is only real if the design-save path actually spends it
 * and gives it back on failure. These assertions read the router source, the way
 * design.freeUsage.wiring.test.ts does, because the save mutation needs a
 * database to exercise at runtime.
 */
const designSource = readFileSync(new URL("./design.ts", import.meta.url), "utf8");
const routersSource = readFileSync(new URL("../routers.ts", import.meta.url), "utf8");
const webhookSource = readFileSync(new URL("../stripeWebhook.ts", import.meta.url), "utf8");

describe("designer access wiring", () => {
  it("mounts the router", () => {
    expect(routersSource).toContain('import { designerAccessRouter } from "./routers/designerAccess"');
    expect(routersSource).toContain("designerAccess: designerAccessRouter");
  });

  it("spends a consumer design when a non-affiliate saves a new design", () => {
    expect(designSource).toContain("consumeDesignerDesign(db, userId)");
    // Only for viewers without an affiliate ledger, so nobody is charged twice.
    expect(designSource).toContain("if (usageGate.affiliateId === null)");
  });

  it("refunds the use when the insert fails", () => {
    expect(designSource).toContain("refundDesignerDesign(db, userId, consumerUse)");
  });

  it("maps the refusals to codes the client can branch on", () => {
    expect(designSource).toContain('error.code === "phone_unverified" ? "FORBIDDEN" : "PAYMENT_REQUIRED"');
  });

  it("exempts staff roles from the consumer counter", () => {
    expect(designSource).toContain("!roleIsUnlimitedForTesting(ctx.user.role)");
    expect(designSource).toContain('import { roleIsUnlimitedForTesting } from "@shared/designerAccessPlans"');
  });

  it("does not touch the affiliate five-use ledger", () => {
    expect(designSource).toContain('claimFreeUsage(db, usageGate, "design", { userId })');
    expect(designSource).toContain('assertFreeUsageAvailable(usageGate, "design")');
  });

  it("handles the paid plans before the order path", () => {
    expect(webhookSource).toContain("handleDesignerAccessStripeEvent(event)");
    expect(webhookSource.indexOf("handleDesignerAccessStripeEvent(event)")).toBeLessThan(
      webhookSource.indexOf("fulfillOrder(session.id"),
    );
  });
});
