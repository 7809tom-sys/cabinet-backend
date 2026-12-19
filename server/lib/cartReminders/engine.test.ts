import { describe, expect, it, vi } from "vitest";
import { normalizeCartReminderSettings, type CartReminderSettings } from "@shared/cartReminders";
import type { SendEmailOptions, SendEmailResult } from "../../email";
import {
  cartReminderBlockers,
  handleCartReminderUnsubscribe,
  runCartReminderTick,
  type CartReminderDeps,
  type CartReminderStore,
  type DueCart,
  type ReminderStoreInfo,
  type SendLogInput,
} from "./engine";
import { renderCartReminder } from "./render";

const NOW = new Date("2026-12-06T15:00:00Z");
const HOUR = 60 * 60 * 1000;
const OWNER = "owner@example.com";

const storeSender = { host: "smtp.store.test", port: 465, secure: true, user: "u", pass: "p", from: "hello@store.test" };

function cart(overrides: Partial<DueCart> = {}): DueCart {
  return {
    id: 1,
    userId: 10,
    affiliateId: null,
    email: "shopper@example.com",
    shopperName: "Pat Shopper",
    items: [{ name: "Base cabinet B24", qty: 2, unitPrice: 210.5 }, { name: "Wall cabinet W3030", qty: 1, unitPrice: 180 }],
    lastActivityAt: new Date(NOW.getTime() - 50 * HOUR),
    remindedAt: null,
    unsubscribeToken: "tok_abcdefghijklmnop",
    ...overrides,
  };
}

function setup(options: {
  settings?: Partial<CartReminderSettings>;
  carts?: DueCart[];
  sentToday?: number;
  stores?: Record<number, Partial<ReminderStoreInfo>>;
  suppressed?: string[];
  orderedUsers?: number[];
  mailingAddress?: string;
  sendResult?: SendEmailResult;
} = {}) {
  const settings = normalizeCartReminderSettings({ enabled: true, testMode: true, dailyCap: 25, ...options.settings });
  const marks: Array<{ id: number; status: string; reason: string }> = [];
  const claims: number[] = [];
  const logs: SendLogInput[] = [];
  const suppressedAdded: string[] = [];
  const listCalls: boolean[] = [];
  const carts = options.carts ?? [cart()];
  const store: CartReminderStore = {
    getSettings: async () => settings,
    countSentSince: async () => options.sentToday ?? 0,
    listDueCarts: async (_due, _notBefore, limit, includeHouse) => {
      listCalls.push(includeHouse);
      return carts.filter((c) => includeHouse || c.affiliateId != null).slice(0, limit);
    },
    claimCart: async (id) => { claims.push(id); return true; },
    markCart: async (id, status, reason) => { marks.push({ id, status, reason }); },
    isSuppressed: async (email) => (options.suppressed ?? []).includes(email),
    suppress: async (email) => { suppressedAdded.push(email); },
    hasOrderSince: async (userId) => (options.orderedUsers ?? []).includes(userId),
    loadStore: async (affiliateId) => {
      const s = options.stores?.[affiliateId];
      if (!s) return null;
      return {
        affiliateId,
        storeName: "Reaves Way Cabinets",
        slug: "reavesway",
        active: true,
        publicAddress: "1 Store St, Osprey, FL",
        remindersOn: true,
        sender: storeSender,
        publicEmail: "",
        ...s,
      };
    },
    logSend: async (row) => { logs.push(row); },
    findCartEmailByToken: async (token) => (token === "tok_abcdefghijklmnop" ? "shopper@example.com" : null),
  };
  const sendEmail = vi.fn(async (_opts: SendEmailOptions): Promise<SendEmailResult> =>
    options.sendResult ?? { success: true, messageId: "m1", transport: "resend", from: "orders@cabinetdealz.com" });
  const deps: CartReminderDeps = {
    store,
    env: {
      businessName: "Old Guys Cabinetry",
      publicBaseUrl: "https://www.cabinetdealz.com",
      mailingAddress: options.mailingAddress ?? "",
      ownerEmail: OWNER,
    },
    sendEmail,
    now: () => NOW,
  };
  return { deps, sendEmail, marks, claims, logs, suppressedAdded, listCalls };
}

describe("runCartReminderTick", () => {
  it("does nothing while the switch is off", async () => {
    const t = setup({ settings: { enabled: false } });
    const report = await runCartReminderTick(t.deps);
    expect(report.ran).toBe(false);
    expect(t.sendEmail).not.toHaveBeenCalled();
    expect(t.claims).toEqual([]);
  });

  it("is off and in test mode by default", () => {
    expect(normalizeCartReminderSettings(null)).toEqual({ enabled: false, testMode: true, dailyCap: 25 });
  });

  it("in test mode sends only to the owner, never the shopper", async () => {
    const t = setup();
    const report = await runCartReminderTick(t.deps);
    expect(report.sent).toBe(1);
    expect(t.sendEmail).toHaveBeenCalledTimes(1);
    const sent = t.sendEmail.mock.calls[0][0];
    expect(sent.to).toBe(OWNER);
    expect(sent.subject).toContain("[TEST for shopper@example.com]");
    expect(t.logs[0]).toMatchObject({ toEmail: OWNER, shopperEmail: "shopper@example.com", testMode: true, status: "sent" });
    expect(t.claims).toEqual([1]);
  });

  it("in live mode sends to the shopper", async () => {
    const t = setup({ settings: { testMode: false }, mailingAddress: "123 Main St, Tampa, FL" });
    await runCartReminderTick(t.deps);
    expect(t.sendEmail.mock.calls[0][0].to).toBe("shopper@example.com");
    expect(t.sendEmail.mock.calls[0][0].subject).toBe("You left something in your cart");
  });

  it("stops at the daily cap, counting what already went out today", async () => {
    const carts = [cart({ id: 1 }), cart({ id: 2, userId: 11 }), cart({ id: 3, userId: 12 })];
    const t = setup({ carts, settings: { dailyCap: 5 }, sentToday: 3 });
    const report = await runCartReminderTick(t.deps);
    expect(report.sent).toBe(2);
    expect(t.sendEmail).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the cap is already used up", async () => {
    const t = setup({ settings: { dailyCap: 2 }, sentToday: 2 });
    await runCartReminderTick(t.deps);
    expect(t.sendEmail).not.toHaveBeenCalled();
  });

  it("skips unsubscribed addresses", async () => {
    const t = setup({ suppressed: ["shopper@example.com"] });
    await runCartReminderTick(t.deps);
    expect(t.sendEmail).not.toHaveBeenCalled();
    expect(t.marks[0]).toMatchObject({ status: "skipped", reason: "unsubscribed" });
  });

  it("clears the cart when the shopper ordered after changing it", async () => {
    const t = setup({ orderedUsers: [10] });
    await runCartReminderTick(t.deps);
    expect(t.sendEmail).not.toHaveBeenCalled();
    expect(t.marks[0]).toMatchObject({ status: "cleared" });
  });

  it("does not remind the same shopper about a store twice within the quiet period", async () => {
    const t = setup({ carts: [cart({ remindedAt: new Date(NOW.getTime() - 5 * 24 * HOUR) })] });
    await runCartReminderTick(t.deps);
    expect(t.sendEmail).not.toHaveBeenCalled();
    expect(t.marks[0].status).toBe("skipped");
  });

  describe("affiliate stores", () => {
    it("sends from the store's own mailbox when the store has reminders on", async () => {
      const t = setup({ carts: [cart({ affiliateId: 7 })], stores: { 7: {} } });
      await runCartReminderTick(t.deps);
      const sent = t.sendEmail.mock.calls[0][0];
      expect(sent.sender).toEqual(storeSender);
      expect(sent.html).toContain("Reaves Way Cabinets");
      expect(sent.html).toContain("https://www.cabinetdealz.com/store/reavesway/cart");
    });

    it("skips the store's shoppers while the store has reminders off", async () => {
      const t = setup({ carts: [cart({ affiliateId: 7 })], stores: { 7: { remindersOn: false } } });
      await runCartReminderTick(t.deps);
      expect(t.sendEmail).not.toHaveBeenCalled();
      expect(t.marks[0].reason).toBe("store has cart reminders off");
    });

    it("sends from the main Old Guys Cabinetry address, in the store's name, when the store has no mailbox", async () => {
      const t = setup({
        settings: { testMode: false },
        carts: [cart({ affiliateId: 7 })],
        stores: { 7: { sender: null, publicEmail: "hello@reavesway.test" } },
      });
      const report = await runCartReminderTick(t.deps);
      expect(report.sent).toBe(1);
      const sent = t.sendEmail.mock.calls[0][0];
      expect(sent.sender).toBeNull();
      expect(sent.to).toBe("shopper@example.com");
      expect(sent.replyTo).toBe("hello@reavesway.test");
      expect(sent.html).toContain("Reaves Way Cabinets");
      expect(sent.html).toContain("1 Store St, Osprey, FL");
      expect(sent.html).toContain("https://www.cabinetdealz.com/store/reavesway/cart");
      expect(t.marks).toEqual([]);
    });

    it("sets no reply-to when the store has neither a mailbox nor a public email", async () => {
      const t = setup({ carts: [cart({ affiliateId: 7 })], stores: { 7: { sender: null } } });
      await runCartReminderTick(t.deps);
      const sent = t.sendEmail.mock.calls[0][0];
      expect(sent.sender).toBeNull();
      expect(sent.replyTo).toBeUndefined();
    });

    it("leaves reply-to to the store's own mailbox when it has one", async () => {
      const t = setup({ carts: [cart({ affiliateId: 7 })], stores: { 7: { publicEmail: "hello@reavesway.test" } } });
      await runCartReminderTick(t.deps);
      expect(t.sendEmail.mock.calls[0][0].replyTo).toBeUndefined();
    });

    it("in live mode skips a store with no postal address", async () => {
      const t = setup({ settings: { testMode: false }, carts: [cart({ affiliateId: 7 })], stores: { 7: { publicAddress: "" } } });
      await runCartReminderTick(t.deps);
      expect(t.sendEmail).not.toHaveBeenCalled();
    });

    it("skips an inactive store", async () => {
      const t = setup({ carts: [cart({ affiliateId: 7 })], stores: { 7: { active: false } } });
      await runCartReminderTick(t.deps);
      expect(t.sendEmail).not.toHaveBeenCalled();
    });
  });

  it("in live mode leaves Old Guys Cabinetry's own carts waiting until a postal address is set", async () => {
    const t = setup({ settings: { testMode: false }, carts: [cart(), cart({ id: 2, affiliateId: 7 })], stores: { 7: {} } });
    await runCartReminderTick(t.deps);
    expect(t.listCalls).toEqual([false]);
    expect(t.sendEmail).toHaveBeenCalledTimes(1);
    expect(t.sendEmail.mock.calls[0][0].sender).toEqual(storeSender);
    expect(t.marks).toEqual([]);
  });

  it("does not retry a failed send and does not count it against the cap", async () => {
    const t = setup({ sendResult: { success: false, error: "550 mailbox unavailable" } });
    const report = await runCartReminderTick(t.deps);
    expect(report.failed).toBe(1);
    expect(report.capRemaining).toBe(25);
    expect(t.marks[0]).toMatchObject({ status: "skipped" });
    expect(t.logs[0].status).toBe("failed");
  });

  it("does not send when another run already claimed the cart", async () => {
    const t = setup();
    t.deps.store.claimCart = async () => false;
    await runCartReminderTick(t.deps);
    expect(t.sendEmail).not.toHaveBeenCalled();
  });
});

describe("cartReminderBlockers", () => {
  const env = { businessName: "Old Guys Cabinetry", publicBaseUrl: "https://www.cabinetdealz.com", mailingAddress: "", ownerEmail: OWNER };
  it("names the switch when it is off", () => {
    expect(cartReminderBlockers(env, { enabled: false, testMode: true, dailyCap: 25 })).toHaveLength(1);
  });
  it("needs a postal address only for real sends", () => {
    expect(cartReminderBlockers(env, { enabled: true, testMode: true, dailyCap: 25 })).toEqual([]);
    expect(cartReminderBlockers(env, { enabled: true, testMode: false, dailyCap: 25 })[0]).toContain("OUTREACH_MAILING_ADDRESS");
  });
});

describe("renderCartReminder", () => {
  const base = {
    storeName: "Old Guys Cabinetry",
    storeSlug: null,
    publicBaseUrl: "https://www.cabinetdealz.com",
    mailingAddress: "123 Main St, Tampa, FL",
    unsubscribeToken: "tok_abcdefghijklmnop",
    shopperName: "Pat Shopper",
  };

  it("lists the cart, links back to it, and carries the unsubscribe footer and headers", () => {
    const email = renderCartReminder({ ...base, lines: [{ name: "Base B24", qty: 2, unitPrice: 100 }, { name: "Wall W30", qty: 1, unitPrice: 50.25 }] });
    expect(email.text).toContain("Hi Pat,");
    expect(email.text).toContain("3 items");
    expect(email.text).toContain("Base B24 × 2");
    expect(email.text).toContain("$250.25");
    expect(email.text).toContain("https://www.cabinetdealz.com/cart");
    expect(email.text).toContain("123 Main St, Tampa, FL");
    expect(email.text).toContain("https://www.cabinetdealz.com/api/cart-reminders/unsubscribe/tok_abcdefghijklmnop");
    expect(email.headers["List-Unsubscribe"]).toContain("/api/cart-reminders/unsubscribe/");
    expect(email.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("offers no discount", () => {
    const email = renderCartReminder({ ...base, lines: [{ name: "Base B24", qty: 1, unitPrice: 100 }] });
    expect(email.text).not.toMatch(/discount|% off|coupon|promo/i);
  });

  it("shows no subtotal when a line has no price yet", () => {
    const email = renderCartReminder({ ...base, lines: [{ name: "Quote item", qty: 1, unitPrice: null }] });
    expect(email.text).not.toContain("subtotal");
  });

  it("escapes item names in the HTML", () => {
    const email = renderCartReminder({ ...base, lines: [{ name: "<script>x</script>", qty: 1, unitPrice: 1 }] });
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
  });

  it("names at most five lines and counts the rest", () => {
    const lines = Array.from({ length: 8 }, (_, i) => ({ name: `Item ${i + 1}`, qty: 1, unitPrice: 10 }));
    const email = renderCartReminder({ ...base, lines });
    expect(email.text).toContain("Item 5 × 1");
    expect(email.text).not.toContain("Item 6 × 1");
    expect(email.text).toContain("and 3 more items");
  });
});

describe("handleCartReminderUnsubscribe", () => {
  it("adds the cart's address to the suppression list", async () => {
    const t = setup();
    expect(await handleCartReminderUnsubscribe(t.deps, "tok_abcdefghijklmnop")).toEqual({ ok: true });
    expect(t.suppressedAdded).toEqual(["shopper@example.com"]);
  });

  it("rejects an unknown or malformed token", async () => {
    const t = setup();
    expect(await handleCartReminderUnsubscribe(t.deps, "nope")).toEqual({ ok: false });
    expect(await handleCartReminderUnsubscribe(t.deps, "tok_unknownunknownxx")).toEqual({ ok: false });
    expect(t.suppressedAdded).toEqual([]);
  });
});
