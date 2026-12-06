// Wires the cart reminder job to the real database and mailer. Only the
// scheduler and the public unsubscribe routes call this.

import { getDb } from "../../db";
import { sendEmail } from "../../email";
import { readOutreachEnv } from "../outreach/config";
import { isMissingSchemaError } from "../orderSchemaGuard";
import { runCartReminderTick, type CartReminderDeps, type CartReminderEnv } from "./engine";
import { createCartReminderStore } from "./store";

export const CART_REMINDER_LOG = "[CartReminders]";

/** Business name, site address, postal address and owner address are shared with outreach. */
export function readCartReminderEnv(env: NodeJS.ProcessEnv = process.env): CartReminderEnv {
  const outreach = readOutreachEnv(env);
  return {
    businessName: outreach.businessName,
    publicBaseUrl: outreach.publicBaseUrl,
    mailingAddress: outreach.mailingAddress,
    ownerEmail: outreach.ownerEmail,
  };
}

export async function buildCartReminderDeps(): Promise<CartReminderDeps | null> {
  const db = await getDb();
  if (!db) return null;
  return {
    store: createCartReminderStore(db),
    env: readCartReminderEnv(),
    sendEmail: (opts) => sendEmail(opts),
  };
}

let warnedMissingTables = false;

/** Scheduler entry. Does nothing while the admin switch is off. */
export async function runScheduledCartReminders(): Promise<void> {
  const deps = await buildCartReminderDeps();
  if (!deps) return;
  try {
    const report = await runCartReminderTick(deps);
    if (report.ran && (report.sent || report.failed || report.skipped || report.cleared)) {
      console.log(CART_REMINDER_LOG, JSON.stringify(report));
    }
  } catch (error) {
    if (isMissingSchemaError(error)) {
      if (!warnedMissingTables) {
        warnedMissingTables = true;
        console.warn(`${CART_REMINDER_LOG} Cart reminder tables are missing; run docs/sql/0309 first.`);
      }
      return;
    }
    throw error;
  }
}
