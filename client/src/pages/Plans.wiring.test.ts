import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A payment page that is not reachable, or that posts to an endpoint that does
 * not exist, is worse than no page: the customer presses a button and nothing
 * happens. These read the sources because the page needs a browser and Stripe to
 * exercise end to end.
 */
const page = readFileSync(new URL("./Plans.tsx", import.meta.url), "utf8");
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

describe("plans payment page", () => {
  it("is reachable at the path Stripe returns to", () => {
    expect(app).toContain('path="/plans"');
    expect(app).toContain('lazy(() => import("@/pages/Plans"))');
    // Both routers build their success/cancel URLs from /plans.
    expect(page).toContain('params.get("access")');
    expect(page).toContain('params.get("subscription")');
  });

  it("starts checkout through the two real endpoints", () => {
    expect(page).toContain("trpc.designerAccess.startCheckout.useMutation");
    expect(page).toContain("trpc.designerSubscription.startCheckout.useMutation");
    expect(page).toContain("trpc.designerAccess.plans.useQuery");
    expect(page).toContain("trpc.designerSubscription.plans.useQuery");
  });

  it("lists the consumer plans and the affiliate website plan separately", () => {
    expect(page).toContain("Designer plans");
    expect(page).toContain("Affiliate: website business");
    expect(page).toContain("plan.priceLabel");
  });

  it("sends the customer to the Stripe hosted page", () => {
    expect(page).toContain("window.location.href = data.url");
  });

  it("refreshes the balance after a successful payment", () => {
    expect(page).toContain("status.refetch()");
  });

  it("asks for sign-in instead of calling checkout while signed out", () => {
    expect(page).toContain("if (!user)");
    expect(page).toContain('navigate(signInHref)');
  });
});
