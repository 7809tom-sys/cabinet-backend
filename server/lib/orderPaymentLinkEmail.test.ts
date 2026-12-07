import { describe, expect, it } from "vitest";
import { composeOrderPaymentLinkEmail, HOUSE_PAYMENT_BRAND } from "./orderPaymentLinkEmail";

const order = {
  id: 7,
  requestNumber: "CD-20261203-IU3TF",
  originatorName: "Rich B",
  originatorEmail: "rich@example.com",
};

const url = "https://checkout.stripe.com/c/pay/test-session";

describe("affiliate payment link email", () => {
  it("writes in the store's voice with the full amount due and one payment link", () => {
    const message = composeOrderPaymentLinkEmail({
      order,
      storeName: "First Class Flooring",
      amounts: { merchandiseCents: 64424, discountCents: 0, freightCents: 80122, taxCents: 4516 },
      url,
    });
    expect(message).not.toBeNull();
    expect(message?.to).toBe("rich@example.com");
    expect(message?.subject).toBe("Payment for your First Class Flooring order CD-20261203-IU3TF");
    expect(message?.text).toContain("Hi Rich,");
    expect(message?.text).toContain("Thank you for your order with First Class Flooring.");
    expect(message?.text).toContain("Merchandise: $644.24");
    expect(message?.text).toContain("Freight: $801.22");
    expect(message?.text).toContain("Tax: $45.16");
    expect(message?.text).toContain("Amount due: $1,490.62");
    expect(message?.text).toContain(url);
    expect(message?.text).toContain("Thank you,\nFirst Class Flooring");
    expect(message?.html).toContain(`href="${url}"`);
    expect(message?.html).toContain("Pay $1,490.62 securely");
  });

  it("shows the order total and remaining balance for a partial payment", () => {
    const message = composeOrderPaymentLinkEmail({
      order,
      storeName: "First Class Flooring",
      amounts: { merchandiseCents: 64424, discountCents: 0, freightCents: 80122, taxCents: 4516 },
      paymentCents: 50000,
      url,
    });
    expect(message).not.toBeNull();
    expect(message?.text).toContain("Order total: $1,490.62");
    expect(message?.text).toContain("Payment amount: $500.00");
    expect(message?.text).toContain("Remaining balance: $990.62");
    expect(message?.text).toContain("This link collects a partial payment. The remaining balance can be paid later.");
    expect(message?.text).not.toContain("Merchandise:");
    expect(message?.html).toContain("Pay $500.00 securely");
  });

  it("refuses a partial amount that is zero or above the total", () => {
    const base = {
      order,
      storeName: "Store",
      amounts: { merchandiseCents: 10000, discountCents: 0, freightCents: 0, taxCents: 0 },
      url,
    };
    expect(composeOrderPaymentLinkEmail({ ...base, paymentCents: 0 })).toBeNull();
    expect(composeOrderPaymentLinkEmail({ ...base, paymentCents: 10001 })).toBeNull();
  });

  it("omits freight and tax lines when they are zero", () => {
    const message = composeOrderPaymentLinkEmail({
      order: { id: 9, requestNumber: "CD-9", originatorName: null, originatorEmail: "buyer@example.com" },
      storeName: null,
      amounts: { merchandiseCents: 149062, discountCents: 0, freightCents: 0, taxCents: 0 },
      url,
    });
    expect(message?.subject).toContain(HOUSE_PAYMENT_BRAND);
    expect(message?.text).toContain("Hi there,");
    expect(message?.text).toContain("Merchandise: $1,490.62");
    expect(message?.text).not.toContain("Freight:");
    expect(message?.text).not.toContain("Tax:");
    expect(message?.text).toContain(`Thank you,\n${HOUSE_PAYMENT_BRAND}`);
  });

  it("shows a coupon discount and charges the discounted amount", () => {
    const message = composeOrderPaymentLinkEmail({
      order,
      storeName: "First Class Flooring",
      amounts: { merchandiseCents: 64424, discountCents: 6442, freightCents: 0, taxCents: 0 },
      url,
    });
    expect(message).not.toBeNull();
    expect(message?.text).toContain("Merchandise: $644.24");
    expect(message?.text).toContain("Discount: -$64.42");
    expect(message?.text).toContain("Amount due: $579.82");
    expect(message?.html).toContain("Pay $579.82 securely");
  });

  it("escapes customer and store text in the HTML", () => {
    const message = composeOrderPaymentLinkEmail({
      order: { ...order, originatorName: "<b>Rich</b>", originatorEmail: "rich@example.com" },
      storeName: 'Bob & Sons <b>',
      amounts: { merchandiseCents: 64424, discountCents: 0, freightCents: 0, taxCents: 0 },
      url: `${url}?a=1&b=2`,
    });
    expect(message?.html).toContain("Hi &lt;b&gt;Rich&lt;/b&gt;,");
    expect(message?.html).toContain("Bob &amp; Sons &lt;b&gt;");
    expect(message?.html).toContain("a=1&amp;b=2");
    expect(message?.html).not.toContain("<b>Rich</b>");
  });

  it("refuses to compose without an address, amount, or link", () => {
    const base = {
      order,
      storeName: "Store",
      amounts: { merchandiseCents: 100, discountCents: 0, freightCents: 0, taxCents: 0 },
      url,
    };
    expect(composeOrderPaymentLinkEmail({ ...base, order: { ...order, originatorEmail: null } })).toBeNull();
    expect(composeOrderPaymentLinkEmail({ ...base, order: { ...order, originatorEmail: "not-an-email" } })).toBeNull();
    expect(composeOrderPaymentLinkEmail({
      ...base,
      amounts: { merchandiseCents: 0, discountCents: 0, freightCents: 0, taxCents: 0 },
    })).toBeNull();
    expect(composeOrderPaymentLinkEmail({
      ...base,
      amounts: { merchandiseCents: Number.NaN, discountCents: 0, freightCents: 0, taxCents: 0 },
    })).toBeNull();
    expect(composeOrderPaymentLinkEmail({ ...base, url: "  " })).toBeNull();
  });
});
