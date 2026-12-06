// Public cart reminder routes.
//
//   GET  /api/cart-reminders/unsubscribe/:token   link in every reminder: unsubscribes, shows a confirmation page
//   POST /api/cart-reminders/unsubscribe/:token   RFC 8058 one-click (List-Unsubscribe-Post) from mail apps
//
// Both work even while reminders are switched off, so a link in an email that
// already went out always works. Neither ever sends mail.

import type { Express, Request, Response } from "express";
import { unsubscribePage } from "./outreachHttp";
import { handleCartReminderUnsubscribe } from "./lib/cartReminders/engine";
import { buildCartReminderDeps, CART_REMINDER_LOG, readCartReminderEnv } from "./lib/cartReminders/runtime";

async function unsubscribe(req: Request, res: Response, kind: string): Promise<void> {
  res.set("Cache-Control", "no-store");
  let ok = false;
  try {
    const deps = await buildCartReminderDeps();
    if (deps) ok = (await handleCartReminderUnsubscribe(deps, String(req.params.token ?? ""))).ok;
  } catch (error) {
    console.error(`${CART_REMINDER_LOG} ${kind} unsubscribe failed`, error instanceof Error ? error.message : "unknown");
  }
  res.status(ok ? 200 : 404).type("html").send(unsubscribePage(readCartReminderEnv().businessName, ok));
}

/** Register after express.json()/urlencoded(). */
export function registerCartReminderPublicRoutes(app: Express): void {
  app.get("/api/cart-reminders/unsubscribe/:token", (req, res) => unsubscribe(req, res, "link"));
  app.post("/api/cart-reminders/unsubscribe/:token", (req, res) => unsubscribe(req, res, "one-click"));
}
