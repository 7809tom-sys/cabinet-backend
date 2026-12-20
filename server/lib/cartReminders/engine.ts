// Abandoned-cart reminder job. Every run looks for signed-in shoppers' carts
// that have not changed for CART_REMINDER_DELAY_HOURS and sends each one
// reminder, within the daily cap. All I/O goes through injected dependencies so
// tests run with a fake store and a mocked mailer.
//
// Safety rules, in the order they are checked:
//   - nothing runs unless the admin switch is on;
//   - test mode sends every reminder to the owner's address, never the shopper;
//   - the daily cap counts every sent reminder, test or real, in the last 24 h;
//   - an unsubscribed address, a shopper who ordered after changing the cart, or
//     a shopper already reminded for that store in the last CART_REMINDER_QUIET_DAYS
//     is skipped;
//   - an affiliate store's shoppers are reminded only while that store's switch
//     is on. The email is in the store's name and goes out from the store's own
//     mailbox when one is set up, otherwise from the main Old Guys Cabinetry address
//     with the store's public email as reply-to (if it has one);
//   - real (not test) mail needs a postal address for the footer.

import {
  CART_REMINDER_DELAY_HOURS,
  CART_REMINDER_MAX_AGE_DAYS,
  CART_REMINDER_QUIET_DAYS,
  cartReminderLines,
  type CartReminderSettings,
} from "@shared/cartReminders";
import type { AffiliateSmtpSender, SendEmailOptions, SendEmailResult } from "../../email";
import { renderCartReminder } from "./render";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_CARTS_PER_RUN = 200;

export type DueCart = {
  id: number;
  userId: number;
  affiliateId: number | null;
  email: string;
  shopperName: string | null;
  items: unknown;
  lastActivityAt: Date;
  remindedAt: Date | null;
  unsubscribeToken: string;
};

export type ReminderStoreInfo = {
  affiliateId: number;
  storeName: string;
  slug: string;
  active: boolean;
  publicAddress: string;
  remindersOn: boolean;
  /** The store's own mailbox, or null to send from the main Old Guys Cabinetry address. */
  sender: AffiliateSmtpSender | null;
  /** The store's public contact email: the reply-to when the main address sends for the store. */
  publicEmail: string;
};

export type SendLogInput = {
  cartId: number;
  userId: number;
  affiliateId: number | null;
  shopperEmail: string;
  toEmail: string;
  testMode: boolean;
  status: "sent" | "failed";
  error?: string | null;
  transport?: string | null;
  fromAddress?: string | null;
  providerMessageId?: string | null;
};

export interface CartReminderStore {
  getSettings(): Promise<CartReminderSettings>;
  countSentSince(since: Date): Promise<number>;
  /** Open carts last changed between notBefore and dueBefore, oldest first. includeHouse=false leaves Old Guys Cabinetry's own carts out. */
  listDueCarts(dueBefore: Date, notBefore: Date, limit: number, includeHouse: boolean): Promise<DueCart[]>;
  /** Marks the cart reminded only if it is still open and unchanged. False = someone else has it, or it changed. */
  claimCart(id: number, lastActivityAt: Date, now: Date): Promise<boolean>;
  markCart(id: number, status: "skipped" | "cleared", reason: string): Promise<void>;
  isSuppressed(email: string): Promise<boolean>;
  suppress(email: string, reason: "unsubscribe" | "bounce" | "manual", source: string): Promise<void>;
  hasOrderSince(userId: number, since: Date): Promise<boolean>;
  loadStore(affiliateId: number): Promise<ReminderStoreInfo | null>;
  logSend(row: SendLogInput): Promise<void>;
  findCartEmailByToken(token: string): Promise<string | null>;
}

export type CartReminderEnv = {
  businessName: string;
  publicBaseUrl: string;
  /** Postal address for Old Guys Cabinetry's own reminders. */
  mailingAddress: string;
  /** Test mode sends here. Also the reply-to for Old Guys Cabinetry's own reminders. */
  ownerEmail: string;
};

export type CartReminderDeps = {
  store: CartReminderStore;
  env: CartReminderEnv;
  sendEmail: (opts: SendEmailOptions) => Promise<SendEmailResult>;
  now?: () => Date;
};

export type CartReminderReport = {
  ran: boolean;
  reason?: string;
  testMode?: boolean;
  sent: number;
  failed: number;
  skipped: number;
  cleared: number;
  waiting: number;
  capRemaining?: number;
};

/** Why real reminders cannot go out right now (empty = they can). Test mode needs none of these. */
export function cartReminderBlockers(env: CartReminderEnv, settings: CartReminderSettings): string[] {
  const blockers: string[] = [];
  if (!settings.enabled) blockers.push("The cart reminder switch is off.");
  if (!settings.testMode && !env.mailingAddress.trim()) {
    blockers.push("OUTREACH_MAILING_ADDRESS is not set on the server, so Old Guys Cabinetry's own shoppers are not reminded. The law requires a postal address in this kind of email. Affiliate stores use their own address.");
  }
  if (settings.testMode && !env.ownerEmail.trim()) blockers.push("Test mode has no address to send to. Set OWNER_EMAIL on the server.");
  return blockers;
}

export async function runCartReminderTick(deps: CartReminderDeps): Promise<CartReminderReport> {
  const now = (deps.now ?? (() => new Date()))();
  const report: CartReminderReport = { ran: false, sent: 0, failed: 0, skipped: 0, cleared: 0, waiting: 0 };
  const settings = await deps.store.getSettings();
  if (!settings.enabled) return { ...report, reason: "switch is off" };
  const testMode = settings.testMode;
  const owner = deps.env.ownerEmail.trim();
  if (testMode && !owner) return { ...report, reason: "test mode has no owner address" };
  report.ran = true;
  report.testMode = testMode;

  const sentToday = await deps.store.countSentSince(new Date(now.getTime() - DAY_MS));
  let remaining = Math.max(0, settings.dailyCap - sentToday);
  report.capRemaining = remaining;
  if (remaining === 0) return report;

  const houseAddress = deps.env.mailingAddress.trim();
  // Without a postal address, Old Guys Cabinetry's own carts wait (open) until it is set.
  const houseReady = testMode || houseAddress !== "";
  if (!houseReady) report.reason = "Old Guys Cabinetry's own carts wait for OUTREACH_MAILING_ADDRESS";
  const due = await deps.store.listDueCarts(
    new Date(now.getTime() - CART_REMINDER_DELAY_HOURS * HOUR_MS),
    new Date(now.getTime() - CART_REMINDER_MAX_AGE_DAYS * DAY_MS),
    MAX_CARTS_PER_RUN,
    houseReady,
  );
  const stores = new Map<number, ReminderStoreInfo | null>();

  for (const cart of due) {
    if (remaining <= 0) break;
    const skip = async (reason: string) => {
      await deps.store.markCart(cart.id, "skipped", reason);
      report.skipped += 1;
    };

    if (cart.remindedAt && now.getTime() - cart.remindedAt.getTime() < CART_REMINDER_QUIET_DAYS * DAY_MS) {
      await skip("already reminded about this store's cart recently");
      continue;
    }
    if (await deps.store.isSuppressed(cart.email)) { await skip("unsubscribed"); continue; }
    if (await deps.store.hasOrderSince(cart.userId, cart.lastActivityAt)) {
      await deps.store.markCart(cart.id, "cleared", "ordered after the cart last changed");
      report.cleared += 1;
      continue;
    }
    const lines = cartReminderLines(cart.items);
    if (lines.length === 0) {
      await deps.store.markCart(cart.id, "cleared", "cart is empty");
      report.cleared += 1;
      continue;
    }

    let storeName = deps.env.businessName;
    let storeSlug: string | null = null;
    let address = houseAddress;
    let sender: AffiliateSmtpSender | null = null;
    let replyTo: string | undefined = owner || undefined;
    if (cart.affiliateId != null) {
      if (!stores.has(cart.affiliateId)) stores.set(cart.affiliateId, await deps.store.loadStore(cart.affiliateId));
      const store = stores.get(cart.affiliateId) ?? null;
      if (!store) { await skip("store not found"); continue; }
      if (!store.active) { await skip("store is not active"); continue; }
      if (!store.remindersOn) { await skip("store has cart reminders off"); continue; }
      if (!testMode && !store.publicAddress.trim()) { await skip("store has no postal address for the email footer"); continue; }
      storeName = store.storeName;
      storeSlug = store.slug;
      address = store.publicAddress.trim();
      sender = store.sender;
      // The store's own mailbox takes replies itself. Without one, the main
      // Old Guys Cabinetry address sends and replies go to the store's public email.
      replyTo = store.sender ? undefined : store.publicEmail.trim() || undefined;
    } else if (!houseReady) {
      // Not listed when the address is missing; kept as a guard. The cart stays open.
      report.waiting += 1;
      continue;
    }

    if (!(await deps.store.claimCart(cart.id, cart.lastActivityAt, now))) continue;

    const to = testMode ? owner : cart.email;
    const email = renderCartReminder({
      storeName,
      storeSlug,
      publicBaseUrl: deps.env.publicBaseUrl,
      mailingAddress: address,
      unsubscribeToken: cart.unsubscribeToken,
      shopperName: cart.shopperName,
      lines,
      testFor: testMode ? cart.email : null,
    });
    const result = await deps.sendEmail({
      to,
      subject: email.subject,
      text: email.text,
      html: email.html,
      headers: email.headers,
      replyTo,
      sender,
    });
    await deps.store.logSend({
      cartId: cart.id,
      userId: cart.userId,
      affiliateId: cart.affiliateId,
      shopperEmail: cart.email,
      toEmail: to,
      testMode,
      status: result.success ? "sent" : "failed",
      error: result.success ? null : (result.error ?? "send failed").slice(0, 1000),
      transport: result.transport ?? null,
      fromAddress: result.from ?? null,
      providerMessageId: result.messageId ?? null,
    });
    if (result.success) {
      report.sent += 1;
      remaining -= 1;
    } else {
      // No retry: a failing mailbox must not send the same shopper a reminder later by surprise.
      await deps.store.markCart(cart.id, "skipped", `send failed: ${(result.error ?? "unknown").slice(0, 120)}`);
      report.failed += 1;
    }
  }
  report.capRemaining = remaining;
  return report;
}

/** Unsubscribe link and one-click header. Works even while reminders are switched off. */
export async function handleCartReminderUnsubscribe(deps: Pick<CartReminderDeps, "store">, token: string): Promise<{ ok: boolean }> {
  const clean = token.trim();
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(clean)) return { ok: false };
  const email = await deps.store.findCartEmailByToken(clean);
  if (!email) return { ok: false };
  await deps.store.suppress(email, "unsubscribe", "link");
  return { ok: true };
}
