// Builds the one abandoned-cart reminder email: who it is from, what is in the
// cart, one link back to the cart, and the footer the law requires (why they
// got it, a postal address and a working unsubscribe link), plus the
// List-Unsubscribe headers for one-click unsubscribe in mail apps.
// No discount, no AI: the wording is fixed.

import {
  CART_REMINDER_EMAIL_LINES,
  cartReminderItemCount,
  cartReminderSubtotal,
  type CartReminderLine,
} from "@shared/cartReminders";

export type RenderedCartReminder = {
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
};

export function cartReminderUnsubscribeUrl(publicBaseUrl: string, token: string): string {
  return `${publicBaseUrl}/api/cart-reminders/unsubscribe/${encodeURIComponent(token)}`;
}

/** The cart page of the store the shopper was in. */
export function cartReminderCartUrl(publicBaseUrl: string, storeSlug: string | null): string {
  return storeSlug ? `${publicBaseUrl}/store/${encodeURIComponent(storeSlug)}/cart` : `${publicBaseUrl}/cart`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(value: number): string {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** First word of the account name, if it looks like a name. */
export function greetingName(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first || first.includes("@") || first.length > 40) return null;
  return first;
}

export function renderCartReminder(input: {
  storeName: string;
  storeSlug: string | null;
  publicBaseUrl: string;
  mailingAddress: string;
  unsubscribeToken: string;
  shopperName: string | null;
  lines: readonly CartReminderLine[];
  /** Test mode: the subject names the shopper so the owner can tell test copies apart. */
  testFor?: string | null;
}): RenderedCartReminder {
  const unsub = cartReminderUnsubscribeUrl(input.publicBaseUrl, input.unsubscribeToken);
  const cartUrl = cartReminderCartUrl(input.publicBaseUrl, input.storeSlug);
  const count = cartReminderItemCount(input.lines);
  const subtotal = cartReminderSubtotal(input.lines);
  const shown = input.lines.slice(0, CART_REMINDER_EMAIL_LINES);
  const more = input.lines.length - shown.length;
  const first = greetingName(input.shopperName);

  const baseSubject = "You left something in your cart";
  const subject = input.testFor ? `[TEST for ${input.testFor}] ${baseSubject}` : baseSubject;
  const greeting = first ? `Hi ${first},` : "Hi,";
  const intro = `You left ${count === 1 ? "an item" : `${count} items`} in your cart at ${input.storeName}. We saved it for you, so you can pick up where you left off.`;
  const lineText = (line: CartReminderLine) => `${line.name} × ${line.qty}`;
  const moreText = more > 0 ? `and ${more} more ${more === 1 ? "item" : "items"}` : null;
  const subtotalText = subtotal != null ? `Cart subtotal: ${money(subtotal)} (before shipping and tax)` : null;
  const help = "Questions about sizes, finishes or delivery? Just reply to this email.";
  const why = `You're getting this because you added items to your cart at ${input.storeName} while signed in to your account. This is the only reminder we'll send about this cart.`;
  const address = input.mailingAddress.trim();

  const text = [
    greeting,
    intro,
    [...shown.map((line) => `- ${lineText(line)}`), ...(moreText ? [`- ${moreText}`] : [])].join("\n"),
    ...(subtotalText ? [subtotalText] : []),
    `Return to your cart: ${cartUrl}`,
    help,
    input.storeName,
    "—",
    why,
    address ? `${input.storeName} · ${address}` : input.storeName,
    `Unsubscribe from cart reminders: ${unsub}`,
  ].join("\n\n");

  const small = "margin:0 0 6px;font-size:12px;color:#6b7280";
  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:600px">`,
    `<p style="margin:0 0 14px">${escapeHtml(greeting)}</p>`,
    `<p style="margin:0 0 14px">${escapeHtml(intro)}</p>`,
    `<ul style="margin:0 0 14px;padding-left:20px">`,
    ...shown.map((line) => `<li>${escapeHtml(lineText(line))}</li>`),
    ...(moreText ? [`<li>${escapeHtml(moreText)}</li>`] : []),
    `</ul>`,
    ...(subtotalText ? [`<p style="margin:0 0 14px">${escapeHtml(subtotalText)}</p>`] : []),
    `<p style="margin:0 0 18px"><a href="${escapeHtml(cartUrl)}" style="display:inline-block;background:#1a2b4a;color:#ffffff;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:6px">Return to your cart</a></p>`,
    `<p style="margin:0 0 14px">${escapeHtml(help)}</p>`,
    `<p style="margin:0 0 24px">${escapeHtml(input.storeName)}</p>`,
    `<hr style="border:none;border-top:1px solid #e5e7eb;margin:0 0 12px">`,
    `<p style="${small}">${escapeHtml(why)}</p>`,
    `<p style="${small}">${escapeHtml(address ? `${input.storeName} · ${address}` : input.storeName)}</p>`,
    `<p style="margin:0;font-size:12px;color:#6b7280"><a href="${escapeHtml(unsub)}" style="color:#6b7280">Unsubscribe</a> from cart reminders.</p>`,
    `</div>`,
  ].join("");

  return {
    subject,
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${unsub}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
