// Abandoned-cart reminders: the fixed rules, shared by the server and the site.
// The same file lives in cabinet-frontend/shared/cartReminders.ts.

/** One reminder, this long after the shopper last changed the cart. */
export const CART_REMINDER_DELAY_HOURS = 48;
/** A cart left longer than this is not reminded at all (e.g. when the switch is first turned on). */
export const CART_REMINDER_MAX_AGE_DAYS = 7;
/** A shopper who was reminded about a store's cart is not reminded again for that store before this. */
export const CART_REMINDER_QUIET_DAYS = 30;

export const CART_REMINDER_DAILY_CAP_DEFAULT = 25;
export const CART_REMINDER_DAILY_CAP_MAX = 500;

/** What the site sends at most: more lines or a larger payload is refused. */
export const CART_REMINDER_MAX_LINES = 300;
export const CART_REMINDER_MAX_PAYLOAD_BYTES = 200_000;

/** Lines named in the email; the rest are counted ("and 3 more"). */
export const CART_REMINDER_EMAIL_LINES = 5;

export type CartReminderSettings = {
  enabled: boolean;
  testMode: boolean;
  dailyCap: number;
};

export const DEFAULT_CART_REMINDER_SETTINGS: CartReminderSettings = {
  enabled: false,
  testMode: true,
  dailyCap: CART_REMINDER_DAILY_CAP_DEFAULT,
};

export function normalizeCartReminderSettings(
  row: Partial<CartReminderSettings> | null | undefined,
): CartReminderSettings {
  const cap = Number(row?.dailyCap);
  return {
    enabled: row?.enabled === true,
    // Anything but an explicit false keeps test mode on.
    testMode: row?.testMode !== false,
    dailyCap: Number.isInteger(cap) && cap >= 0
      ? Math.min(cap, CART_REMINDER_DAILY_CAP_MAX)
      : CART_REMINDER_DAILY_CAP_DEFAULT,
  };
}

/** One cart line as the email shows it. Built from the saved cart, never trusted for billing. */
export type CartReminderLine = {
  name: string;
  qty: number;
  unitPrice: number | null;
};

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Reads name, quantity and price from saved cart lines. Unknown shapes are dropped. */
export function cartReminderLines(items: unknown): CartReminderLine[] {
  if (!Array.isArray(items)) return [];
  const lines: CartReminderLine[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const qty = Number(item.qty);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const name = cleanText(item.name, 120) || cleanText(item.masterCode, 60);
    if (!name) continue;
    const price = item.unitPrice == null ? null : Number(item.unitPrice);
    lines.push({
      name,
      qty: Math.floor(qty),
      unitPrice: price != null && Number.isFinite(price) && price >= 0 ? price : null,
    });
  }
  return lines;
}

/** Total units in the cart. */
export function cartReminderItemCount(lines: readonly CartReminderLine[]): number {
  return lines.reduce((sum, line) => sum + line.qty, 0);
}

/** Subtotal only when every line has a price; otherwise null (the email then shows no total). */
export function cartReminderSubtotal(lines: readonly CartReminderLine[]): number | null {
  if (lines.length === 0 || lines.some((line) => line.unitPrice == null)) return null;
  const cents = lines.reduce((sum, line) => sum + Math.round((line.unitPrice ?? 0) * 100) * line.qty, 0);
  return cents / 100;
}

/** "house" for the Old Guys Cabinetry site, "affiliate:<id>" for a store. */
export function cartReminderScopeKey(affiliateId: number | null): string {
  return affiliateId == null ? "house" : `affiliate:${affiliateId}`;
}
