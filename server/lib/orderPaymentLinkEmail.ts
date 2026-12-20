// ─── Customer payment-link email ─────────────────────────────────────────────
// The friendly nudge for an unpaid order. The customer bought from a store, so
// the message is written in that store's voice: the affiliate mailbox carries
// it when one is configured and verified, and the shared platform sender is the
// fallback. Old Guys Cabinetry signs only a house order.
//
// `totalAmount` on the order is the merchandise subtotal, so the amount due is
// itemised here: merchandise + freight (zero for pickup) + tax. This matches
// the normal checkout and the admin reconciliation total.

import {
  paymentLinkTotalCents,
  type PaymentLinkAmounts,
} from "./orderPaymentLinkAmounts";
import { INVOICE_RESTOCKING_FEE_TERMS } from "./orderInvoicePdf";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Store name shown when the order did not come through an affiliate storefront. */
export const HOUSE_PAYMENT_BRAND = "Old Guys Cabinetry";

export type PaymentLinkEmailOrder = {
  id: number;
  requestNumber?: string | null;
  originatorName?: string | null;
  originatorEmail?: string | null;
};

export type PaymentLinkEmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

export type PaymentLinkEmailItem = {
  description: string;
  qty: number;
  amountCents: number;
};

/**
 * Extra blocks for the admin payment-link email. All of them are optional.
 * The offer is the admin's own words. A coupon label is Stripe's coupon, not
 * a discount this file calculates. Neither one changes Amount due.
 */
export type PaymentLinkEmailExtras = {
  items?: PaymentLinkEmailItem[];
  offerText?: string | null;
  couponLabel?: string | null;
  invoiceAttached?: boolean;
  designAttached?: boolean;
  designName?: string | null;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function paymentLinkCustomerEmail(
  order: Pick<PaymentLinkEmailOrder, "originatorEmail">,
): string | null {
  const email = order.originatorEmail?.trim() ?? "";
  return email.length > 0 && email.length <= 320 && EMAIL_PATTERN.test(email) ? email : null;
}

export function paymentLinkOrderNumber(
  order: Pick<PaymentLinkEmailOrder, "id" | "requestNumber">,
): string {
  const stored = order.requestNumber?.trim();
  return stored ? stored.replace(/^#+/, "") : String(order.id);
}

/** The store's own name for its order; the house brand otherwise. */
export function paymentLinkBrand(storeName: string | null | undefined): string {
  return storeName?.trim() || HOUSE_PAYMENT_BRAND;
}

function formatUsd(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** The amount lines shown in the email, omitting zero components. */
export function paymentLinkAmountLines(amounts: PaymentLinkAmounts): Array<{ label: string; amount: string }> {
  const lines: Array<{ label: string; amount: string }> = [
    { label: "Merchandise", amount: formatUsd(amounts.merchandiseCents) },
  ];
  if (amounts.discountCents > 0) lines.push({ label: "Discount", amount: formatUsd(-amounts.discountCents) });
  if (amounts.freightCents > 0) lines.push({ label: "Freight", amount: formatUsd(amounts.freightCents) });
  if (amounts.taxCents > 0) lines.push({ label: "Tax", amount: formatUsd(amounts.taxCents) });
  return lines;
}

/**
 * The customer-facing payment nudge:
 *
 *   Subject: Payment for your {brand} order {number}
 *
 *   Hi {first name},
 *
 *   Thank you for your order with {brand}. We're ready for the next step:
 *   payment.
 *
 *   Order: {number}
 *   Merchandise: {amount}
 *   [Freight: {amount}]
 *   [Tax: {amount}]
 *   Amount due: {total}
 *
 *   Pay securely by card:
 *   {url}
 *
 *   The link is hosted by Stripe. As soon as payment goes through we email a
 *   receipt and get the order moving. To pay another way, reply to this email.
 *
 *   Thank you,
 *   {brand}
 *
 * When the caller passes a lower paymentCents, the amount block instead shows
 * the order total, the amount this link collects, and the remaining balance,
 * and the message says it is a partial payment.
 *
 * When extras.invoiceAttached is set, the message also lists the invoice lines,
 * says the PDF is attached, and includes the restocking-fee terms. A design
 * PDF is mentioned only when extras.designAttached is set.
 *
 * Returns null when there is no usable customer address, no payable amount, an
 * amount outside 1 cent..total, or no URL, so the caller never sends a broken
 * payment message.
 */
export function composeOrderPaymentLinkEmail(input: {
  order: PaymentLinkEmailOrder;
  storeName?: string | null;
  amounts: PaymentLinkAmounts;
  /** Defaults to the full amount due. A lower amount is a partial payment. */
  paymentCents?: number;
  url: string;
  extras?: PaymentLinkEmailExtras;
}): PaymentLinkEmailMessage | null {
  const to = paymentLinkCustomerEmail(input.order);
  if (!to) return null;
  const { merchandiseCents, discountCents, freightCents, taxCents } = input.amounts;
  if (![merchandiseCents, discountCents, freightCents, taxCents].every((value) => Number.isFinite(value) && value >= 0)) return null;
  const totalCents = paymentLinkTotalCents(input.amounts);
  if (!Number.isFinite(totalCents) || totalCents <= 0) return null;
  const paymentCents = input.paymentCents ?? totalCents;
  if (!Number.isInteger(paymentCents) || paymentCents <= 0 || paymentCents > totalCents) return null;
  const url = input.url.trim();
  if (!url) return null;

  const brand = paymentLinkBrand(input.storeName);
  const orderNumber = paymentLinkOrderNumber(input.order);
  const total = formatUsd(totalCents);
  const payment = formatUsd(paymentCents);
  const remaining = formatUsd(totalCents - paymentCents);
  const partial = paymentCents < totalCents;
  const amountLines = paymentLinkAmountLines(input.amounts);
  const customerName = input.order.originatorName?.trim() ?? "";
  const firstName = customerName.split(/\s+/)[0] ?? "";
  const greeting = firstName ? `Hi ${firstName},` : "Hi there,";
  const reason = `Thank you for your order with ${brand}. We're ready for the next step: payment.`;
  const detailLines = partial
    ? [
      `Order: ${orderNumber}`,
      `Order total: ${total}`,
      `Payment amount: ${payment}`,
      `Remaining balance: ${remaining}`,
    ]
    : [
      `Order: ${orderNumber}`,
      ...amountLines.map((line) => `${line.label}: ${line.amount}`),
      `Amount due: ${total}`,
    ];
  const partialNote = partial
    ? "This link collects a partial payment. The remaining balance can be paid later."
    : null;
  const extras = input.extras;
  const offer = extras?.offerText?.trim() || "";
  const coupon = extras?.couponLabel?.trim() || "";
  const itemLines = (extras?.items ?? [])
    .filter((item) => item.description.trim() && item.qty > 0)
    .map((item) => `${item.qty} × ${item.description.trim()} — ${formatUsd(item.amountCents)}`);
  const invoiceNote = extras?.invoiceAttached
    ? ["Your invoice is attached as a PDF.", ...(itemLines.length ? ["Items:", ...itemLines] : []), INVOICE_RESTOCKING_FEE_TERMS].join("\n")
    : null;
  const designNote = extras?.designAttached
    ? `Your design${extras.designName?.trim() ? ` (${extras.designName.trim()})` : ""} is attached as a PDF.`
    : null;
  const offerNote = offer ? `Offer: ${offer}` : null;
  const couponNote = coupon
    ? `A Stripe coupon will be applied when you pay: ${coupon}. The amount due above is the order total before that coupon.`
    : null;
  const closing = "The link is hosted by Stripe. As soon as payment goes through, we email a receipt and get your order moving. To pay another way, or if you have any questions, just reply to this email.";

  const textParts = [greeting, reason, detailLines.join("\n")];
  if (partialNote) textParts.push(partialNote);
  if (invoiceNote) textParts.push(invoiceNote);
  if (designNote) textParts.push(designNote);
  if (offerNote) textParts.push(offerNote);
  if (couponNote) textParts.push(couponNote);
  textParts.push(`Pay securely by card:\n${url}`, closing, `Thank you,\n${brand}`);
  const text = textParts.join("\n\n");

  const detailHtml = partial
    ? `Order total: ${escapeHtml(total)}<br>Payment amount: <strong>${escapeHtml(payment)}</strong><br>Remaining balance: ${escapeHtml(remaining)}`
    : `${amountLines.map((line) => `${escapeHtml(line.label)}: ${escapeHtml(line.amount)}`).join("<br>")}<br><strong>Amount due: ${escapeHtml(total)}</strong>`;
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1a2b4a;line-height:1.5">
    <p>${escapeHtml(greeting)}</p>
    <p>${escapeHtml(reason)}</p>
    <p>Order: <strong>${escapeHtml(orderNumber)}</strong></p>
    <p>${detailHtml}</p>
    ${partialNote ? `<p>${escapeHtml(partialNote)}</p>` : ""}
    ${invoiceNote ? `<p>${escapeHtml(invoiceNote).replaceAll("\n", "<br>")}</p>` : ""}
    ${designNote ? `<p>${escapeHtml(designNote)}</p>` : ""}
    ${offerNote ? `<p>${escapeHtml(offerNote)}</p>` : ""}
    ${couponNote ? `<p>${escapeHtml(couponNote)}</p>` : ""}
    <p><a href="${escapeHtml(url)}" style="display:inline-block;background:#1a2b4a;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:600">Pay ${escapeHtml(payment)} securely</a></p>
    <p style="font-size:13px;color:#4b5563">If the button does not work, paste this link into your browser:<br><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>
    <p>${escapeHtml(closing)}</p>
    <p>Thank you,<br>${escapeHtml(brand)}</p>
    </body></html>`;

  return {
    to,
    subject: `Payment for your ${brand} order ${orderNumber}`,
    text,
    html,
  };
}
