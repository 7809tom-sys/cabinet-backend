import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { countertopBalanceMetadata, COUNTERTOP_BALANCE_PURPOSE } from "./stripe";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("countertop billing wiring", () => {
  it("tags a countertop checkout so no order path can read it as an order payment", () => {
    const metadata = countertopBalanceMetadata({ orderId: 7, orderNumber: "CD-7" });
    expect(metadata.purpose).toBe(COUNTERTOP_BALANCE_PURPOSE);
    // The order webhook, payment_intent.succeeded and the Stripe history sync
    // all link a payment to an order through these two keys.
    expect(metadata).not.toHaveProperty("order_id");
    expect(metadata).not.toHaveProperty("order_number");
  });

  it("handles a countertop checkout before the order fulfilment path", () => {
    const webhook = read("./stripeWebhook.ts");
    const countertop = webhook.indexOf("session.metadata?.purpose === COUNTERTOP_BALANCE_PURPOSE");
    const fulfil = webhook.indexOf("await fulfillOrder(session.id");
    expect(countertop).toBeGreaterThan(0);
    expect(countertop).toBeLessThan(fulfil);
  });

  it("applies the countertop rule on every order payment path", () => {
    const orders = read("./routers/orders.ts");
    // Card checkout, payment link, invoice, checkout status, admin views.
    expect(orders.match(/readCountertopChargeView\(/g)?.length).toBeGreaterThanOrEqual(5);
    expect(orders).toContain("recordOrderCountertopBilling(db");
    expect(read("./routers/orderTracking.ts")).toContain("orderAmountsDueNow(");
  });
});
