import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_RESTOCKING_FEE_TERMS, createOrderInvoicePdf } from "./orderInvoicePdf";
import { createOrderDesignPdf, savedDesignPdfInput } from "./orderDesignPdf";
import { composeOrderPaymentLinkEmail } from "./orderPaymentLinkEmail";
import {
  choosePaymentLinkDeal,
  paymentLinkCrmActivityBody,
  paymentLinkDealPatch,
} from "./orderPaymentLinkCrm";
import { couponChoiceLabel, paymentLinkCouponFromStripe } from "./paymentLinkCoupons";

/** pdfkit writes WinAnsi text as hex strings, with kerning numbers between the pieces. */
function pdfText(pdf: Buffer): string {
  const parts: string[] = [];
  for (const match of pdf.toString("latin1").matchAll(/<([0-9A-Fa-f]{2,})>/g)) {
    const hex = match[1];
    if (hex.length % 2 !== 0 || hex.length > 800) continue;
    let out = "";
    let printable = true;
    for (let index = 0; index < hex.length; index += 2) {
      const code = Number.parseInt(hex.slice(index, index + 2), 16);
      if (code < 32 || code > 126) {
        printable = false;
        break;
      }
      out += String.fromCharCode(code);
    }
    if (printable) parts.push(out);
  }
  return parts.join("");
}

const amounts = { merchandiseCents: 84000, discountCents: 0, freightCents: 18500, taxCents: 1134 };

describe("payment link invoice PDF", () => {
  it("prints the order, the amount due, and the thirty percent restocking terms", async () => {
    const pdf = await createOrderInvoicePdf({
      invoiceNumber: "CD-1042",
      orderNumber: "CD-1042",
      issuedOn: "2026-12-07",
      customerName: "Ada Lovelace",
      customerEmail: "ada@example.com",
      lines: [{ description: "Base cabinet 36", qty: 2, amountCents: 84000 }],
      ...amounts,
      totalCents: 103634,
      offerText: "Free touch-up kit",
    });
    const text = pdfText(pdf);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(text).toContain("Invoice");
    expect(text).toContain("CD-1042");
    expect(text).toContain("Ada Lovelace");
    expect(text).toContain("Base cabinet 36");
    expect(text).toContain("$840.00");
    expect(text).toContain("$1,036.34");
    expect(text).toContain("thirty percent (30%)");
    expect(text).toContain(INVOICE_RESTOCKING_FEE_TERMS);
    expect(text).toContain("Free touch-up kit");
    expect(text).not.toMatch(/\$0\.00 off|invented/i);
  });
});

describe("payment link design PDF", () => {
  it("skips the PDF when the order has no saved design", () => {
    expect(savedDesignPdfInput(null)).toBeNull();
    expect(savedDesignPdfInput(undefined)).toBeNull();
  });

  it("lists placed cabinets from saved plan data, including a 2020-style code", async () => {
    const input = savedDesignPdfInput({
      name: "Ada kitchen",
      roomType: "Kitchen",
      roomLabel: "Main",
      placedCabinets: [
        { masterCode: "B36", description: "Base cabinet 36", width: 36, qty: 1 },
        { masterCode: "B36", description: "Base cabinet 36", width: 36, qty: 1 },
        { code: "W3030", name: "Wall cabinet 30" },
      ],
    }, "Shaker White");
    expect(input).not.toBeNull();
    expect(input?.cabinets.find((row) => row.code === "B36")?.qty).toBe(2);
    const pdf = await createOrderDesignPdf(input!);
    const text = pdfText(pdf);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(text).toContain("Ada kitchen");
    expect(text).toContain("B36");
    expect(text).toContain("W3030");
    expect(text).toContain("Shaker White");
    expect(text).toContain("2020 Design");
  });

  it("still renders a saved design that has no cabinets", async () => {
    const input = savedDesignPdfInput({ name: "Empty plan", placedCabinets: [] });
    const text = pdfText(await createOrderDesignPdf(input!));
    expect(text).toContain("Empty plan");
    expect(text).toContain("no placed cabinets");
  });
});

describe("payment link email extras", () => {
  const order = {
    id: 1042,
    requestNumber: "CD-1042",
    originatorName: "Ada Lovelace",
    originatorEmail: "ada@example.com",
  };
  const url = "https://checkout.stripe.com/c/pay/cs_test_mock";

  it("keeps the amount due when the offer is only words", () => {
    const message = composeOrderPaymentLinkEmail({
      order,
      storeName: null,
      amounts,
      url,
      extras: {
        items: [{ description: "Base cabinet 36", qty: 2, amountCents: 84000 }],
        offerText: "Free touch-up kit",
        invoiceAttached: true,
        designAttached: true,
        designName: "Ada kitchen",
      },
    });
    expect(message?.text).toContain("Amount due: $1,036.34");
    expect(message?.text).toContain("2 × Base cabinet 36 — $840.00");
    expect(message?.text).toContain("Your invoice is attached as a PDF.");
    expect(message?.text).toContain("thirty percent (30%)");
    expect(message?.text).toContain("Your design (Ada kitchen) is attached as a PDF.");
    expect(message?.text).toContain("Offer: Free touch-up kit");
    expect(message?.text).toContain(url);
    expect(message?.html).toContain("Old Guys Cabinetry");
    expect(message?.text).not.toContain("$0.00");
  });

  it("names a Stripe coupon without reducing the printed total", () => {
    const message = composeOrderPaymentLinkEmail({
      order,
      amounts,
      url,
      extras: {
        invoiceAttached: true,
        couponLabel: "SPRING (10% off)",
      },
    });
    expect(message?.text).toContain("Amount due: $1,036.34");
    expect(message?.text).toContain("SPRING (10% off)");
    expect(message?.text).toContain("order total before that coupon");
  });

  it("does not mention a design PDF when the order has no saved design", () => {
    const message = composeOrderPaymentLinkEmail({
      order,
      amounts,
      url,
      extras: { invoiceAttached: true, designAttached: false },
    });
    expect(message?.text).not.toContain("Your design");
    expect(message?.text).toContain("thirty percent (30%)");
  });
});

describe("payment link CRM activity", () => {
  it("records the time, amount, link, and offer", () => {
    const body = paymentLinkCrmActivityBody({
      sentAtIso: "2026-12-07T23:09:00.000Z",
      amountCents: 103634,
      url: "https://checkout.stripe.com/c/pay/cs_test_mock",
      offerText: "Free touch-up kit",
      couponLabel: "SPRING (10% off)",
    });
    expect(body.startsWith("Payment link emailed")).toBe(true);
    expect(body).toContain("Date: 2026-12-07T23:09:00.000Z");
    expect(body).toContain("Amount: $1,036.34");
    expect(body).toContain("https://checkout.stripe.com/c/pay/cs_test_mock");
    expect(body).toContain("Offer: Free touch-up kit");
    expect(body).toContain("Stripe coupon: SPRING (10% off)");
  });

  it("omits the offer line when the admin left it blank", () => {
    const body = paymentLinkCrmActivityBody({
      sentAtIso: "2026-12-07T23:09:00.000Z",
      amountCents: 100,
      url: "https://checkout.stripe.com/c/pay/cs_test_mock",
      offerText: "   ",
    });
    expect(body).not.toContain("Offer:");
  });

  it("updates an existing customer instead of creating a second deal", () => {
    expect(choosePaymentLinkDeal({
      orderId: 9,
      orderDeals: [{ id: 3, orderRequestId: 9, contactEmail: "ada@example.com" }],
      emailDeals: [],
    })).toEqual({ action: "use", id: 3 });
    expect(choosePaymentLinkDeal({
      orderId: 9,
      orderDeals: [],
      emailDeals: [{ id: 8, orderRequestId: null, contactEmail: "ada@example.com" }],
    })).toEqual({ action: "use", id: 8 });
    expect(choosePaymentLinkDeal({ orderId: 9, orderDeals: [], emailDeals: [] })).toEqual({ action: "create" });
  });

  it("fills only blank contact fields and does not overwrite another order", () => {
    expect(paymentLinkDealPatch(
      { contactName: null, contactEmail: null, contactPhone: "555", orderRequestId: null, estimatedValue: null },
      { contactName: "Ada", contactEmail: "ADA@example.com", contactPhone: "111", orderRequestId: 9, estimatedValue: "10.00" },
    )).toMatchObject({
      contactName: "Ada",
      contactEmail: "ada@example.com",
      orderRequestId: 9,
      estimatedValue: "10.00",
    });
    expect(paymentLinkDealPatch(
      { contactName: "Ada", contactEmail: "ada@example.com", orderRequestId: 4, estimatedValue: "10.00" },
      { contactName: "Someone else", contactEmail: "other@example.com", orderRequestId: 9, estimatedValue: "99.00" },
    )).toEqual({});
  });
});

describe("Stripe coupon choice", () => {
  it("uses the percent Stripe stored and drops a deleted coupon", () => {
    const coupon = paymentLinkCouponFromStripe({ id: "SPRING", name: "Spring", percent_off: 10, valid: true });
    expect(coupon && couponChoiceLabel(coupon)).toBe("Spring (10% off)");
    expect(paymentLinkCouponFromStripe({ id: "OLD", deleted: true })).toBeNull();
    expect(paymentLinkCouponFromStripe({ id: "FLAT", name: "Flat", amount_off: 2500, currency: "usd", valid: true })
      && couponChoiceLabel(paymentLinkCouponFromStripe({ id: "FLAT", name: "Flat", amount_off: 2500, currency: "usd", valid: true })!))
      .toBe("Flat ($25.00 off)");
  });
});

describe("payment link send migration", () => {
  it("is the next file after 0309 and only creates the history table", () => {
    const sql = readFileSync("docs/sql/0311_order_payment_link_sends.tidb.sql", "utf8");
    expect(sql).toContain("cabinet_dealz.order_payment_link_sends");
    expect(sql).toContain("sentAt TIMESTAMP NOT NULL");
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|DROP|INSERT)\b/i);
    expect(sql).toContain("0311");
  });
});
