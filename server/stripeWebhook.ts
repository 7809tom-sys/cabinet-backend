/**
 * Stripe webhook handler for Old Guys Cabinetry.
 * Registered BEFORE express.json() so the raw request body is available for
 * Stripe signature verification.
 */

import type { Express, Request, Response } from "express";
import express from "express";
import type Stripe from "stripe";
import { COUNTERTOP_BALANCE_PURPOSE, fulfillOrder, getStripe } from "./stripe";
import { markCountertopPaid } from "./lib/countertopBillingStore";
import { getDb } from "./db";
import { orderRequests } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { createHardwareCommissionSnapshot } from "./lib/hardwareCommissionSnapshot";
import { markOrderPaidById, sendPaidOrderReceipt } from "./lib/orderReceiptEmail";
import { flagOrderCrmRefund } from "./lib/orderSideEffects";
import { rememberOrderStripePayout } from "./lib/orderStripePayout";
import { createDbPaymentLinkContext, createDrizzleStripePaymentStore } from "./stripePaymentStore";
import { handleMembershipStripeEvent } from "./lib/affiliateMembershipWebhook";
import { handleDesignerSubscriptionStripeEvent } from "./lib/designerSubscription";
import { handleDesignerAccessStripeEvent } from "./lib/designerAccess";
import {
  configuredWebhookSecrets,
  recordStripeWebhookEvent,
  redactSecrets,
  type StripePaymentLineItem,
} from "./stripePaymentRecords";

function constructStripeEvent(body: Buffer, signature: string | string[] | undefined): Stripe.Event {
  const stripe = getStripe();
  const header = Array.isArray(signature) ? signature[0] : signature;
  if (!header) throw new Error("Missing Stripe signature");
  const secrets = configuredWebhookSecrets();
  if (secrets.length === 0) throw new Error("Stripe webhook signing secret is not configured");
  let lastMessage = "Signature verification failed";
  for (const secret of secrets) {
    try {
      return stripe.webhooks.constructEvent(body, header, secret);
    } catch (error) {
      lastMessage = error instanceof Error ? error.message : lastMessage;
    }
  }
  throw new Error(redactSecrets(lastMessage));
}

async function retrieveSessionLineItems(sessionId: string): Promise<StripePaymentLineItem[] | null> {
  const stripe = getStripe();
  const page = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 100 });
  const items = page.data.map((item) => ({
    description: item.description ?? "Item",
    quantity: item.quantity ?? 1,
    amountCents: item.amount_total ?? item.amount_subtotal ?? 0,
  }));
  return items.length > 0 ? items : null;
}

export function registerStripeWebhook(app: Express): void {
  app.post(
    "/api/stripe/webhook",
    express.raw({ type: "application/json" }),
    async (req: Request, res: Response) => {
      const sig = req.headers["stripe-signature"];

      // Stripe's webhook test tool sends synthetic events whose ids start with
      // "evt_test_". Signature is still verified. Those events only confirm the
      // endpoint is reachable; they are not stored as payments.
      let event: Stripe.Event;
      try {
        event = constructStripeEvent(req.body as Buffer, sig);
      } catch (err) {
        const msg = redactSecrets(err instanceof Error ? err.message : "Unknown error");
        console.error("[Stripe Webhook] Signature verification failed:", msg);
        res.status(400).send(`Webhook Error: ${msg}`);
        return;
      }

      if (event.id.startsWith("evt_test_")) {
        console.log("[Stripe Webhook] Test event detected, returning verification response");
        res.json({ verified: true });
        return;
      }

      console.log(`[Stripe Webhook] Event: ${event.type} (${event.id})`);

      try {
        switch (event.type) {
          case "checkout.session.completed":
          case "checkout.session.async_payment_succeeded": {
            const session = event.data.object as import("stripe").Stripe.Checkout.Session;
            const paymentIntentId =
              typeof session.payment_intent === "string"
                ? session.payment_intent
                : session.payment_intent?.id ?? null;

            // A designer access plan ($9.99 pack, $169/month or $1,499/year
            // unlimited) carries purpose=designer_access. Like a membership it
            // never creates an order, so it is handled before the order path.
            const designerAccess = await handleDesignerAccessStripeEvent(event);
            if (designerAccess.handled) {
              console.log(
                `[Stripe Webhook] Designer access ${designerAccess.action} for user ${designerAccess.userId ?? "unknown"} (session ${session.id})`,
              );
              break;
            }

            // A designer subscription Checkout ($1,199 / $1,599 a year) carries
            // purpose=designer_subscription. Like a membership, it never creates
            // or fulfills an order, so it is handled before the order path.
            const designerPlan = await handleDesignerSubscriptionStripeEvent(event);
            if (designerPlan.handled) {
              console.log(
                `[Stripe Webhook] Designer subscription ${designerPlan.action} for user ${designerPlan.userId ?? "unknown"} (session ${session.id})`,
              );
              break;
            }

            // A membership Checkout carries purpose=affiliate_membership. It never
            // creates or fulfills an order, so it is handled before the order path.
            const membership = await handleMembershipStripeEvent(event);
            if (membership.handled) {
              console.log(
                `[Stripe Webhook] Membership ${membership.action} for affiliate ${membership.affiliateId ?? "unknown"} (session ${session.id})`,
              );
              break;
            }

            // A countertop balance checkout pays only the countertop that was
            // pending confirmation. It never fulfills or marks the order paid.
            if (session.metadata?.purpose === COUNTERTOP_BALANCE_PURPOSE) {
              const countertopOrderId = Number(session.metadata?.countertop_order_id);
              if (session.payment_status === "paid" || event.type === "checkout.session.async_payment_succeeded") {
                const db = await getDb();
                const stamped = db && Number.isInteger(countertopOrderId) && countertopOrderId > 0
                  ? await markCountertopPaid(db, countertopOrderId, session.id)
                  : false;
                console.log(`[Stripe Webhook] Countertop checkout ${session.id} for order ${countertopOrderId || "?"} ${stamped ? "recorded as paid" : "was paid but could not be recorded"}`);
              } else {
                console.warn(`[Stripe Webhook] Countertop checkout ${session.id} completed without a paid status.`);
              }
              break;
            }

            if (session.payment_status === "paid" || event.type === "checkout.session.async_payment_succeeded") {
              const orderId = await fulfillOrder(session.id, paymentIntentId);
              console.log(
                `[Stripe Webhook] Checkout ${session.id} confirmed (payment_intent=${paymentIntentId ?? "n/a"})`,
              );
              if (orderId) {
                await rememberOrderStripePayout(orderId, paymentIntentId);
                await sendPaidOrderReceipt(orderId);
              }
              else console.error(`[Order Receipt] Paid checkout ${session.id} did not match an order, so no receipt was sent.`);
            } else {
              console.warn(`[Stripe Webhook] Checkout ${session.id} completed without a paid status.`);
            }
            break;
          }

          case "payment_intent.succeeded": {
            const pi = event.data.object as import("stripe").Stripe.PaymentIntent;
            const purpose = pi.metadata?.purpose?.trim();
            const rawOrderId = Number(pi.metadata?.order_id);
            const orderId = (purpose == null || purpose === "" || purpose === "order") && Number.isInteger(rawOrderId) && rawOrderId > 0
              ? rawOrderId
              : null;
            if (orderId) {
              await markOrderPaidById(orderId, pi.id);
              await createHardwareCommissionSnapshot(orderId);
              await rememberOrderStripePayout(orderId, pi.id);
              await sendPaidOrderReceipt(orderId);
            }
            break;
          }

          case "charge.refunded": {
            const charge = event.data.object as import("stripe").Stripe.Charge;
            const metaId = Number(charge.metadata?.order_id);
            let orderId = Number.isInteger(metaId) && metaId > 0 ? metaId : null;
            const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id ?? null;
            if (!orderId && paymentIntentId) {
              const db = await getDb();
              const [row] = db
                ? await db.select({ id: orderRequests.id }).from(orderRequests).where(eq(orderRequests.stripePaymentIntentId, paymentIntentId)).limit(1)
                : [];
              orderId = row?.id ?? null;
            }
            if (orderId) {
              try {
                await flagOrderCrmRefund(orderId, "Stripe charge.refunded");
              } catch (error) {
                console.error(`[OrderCrm] Refund for order ${orderId} was received, but the CRM flag failed: ${error instanceof Error ? error.message : String(error)}`);
              }
            }
            break;
          }

          case "payment_intent.payment_failed": {
            const pi = event.data.object as import("stripe").Stripe.PaymentIntent;
            console.warn(`[Stripe Webhook] Payment failed: ${pi.id}`);
            break;
          }

          // ─── Membership renewals (Stripe subscription billing) ─────────────
          // A monthly membership is a real Stripe subscription, so every later
          // month arrives as invoice.paid rather than another checkout session.
          // invoice.payment_failed flags the member past_due instead of silently
          // dropping their access. Any non-membership invoice falls through
          // untouched (handled: false).
          case "invoice.paid":
          case "invoice.payment_failed":
          case "customer.subscription.deleted": {
            const designerAccess = await handleDesignerAccessStripeEvent(event);
            if (designerAccess.handled) {
              console.log(`[Stripe Webhook] Designer access ${designerAccess.action} (${event.type})`);
              break;
            }
            const designerPlan = await handleDesignerSubscriptionStripeEvent(event);
            if (designerPlan.handled) {
              console.log(`[Stripe Webhook] Designer subscription ${designerPlan.action} (${event.type})`);
              break;
            }
            const membership = await handleMembershipStripeEvent(event);
            if (membership.handled) {
              console.log(
                `[Stripe Webhook] Membership ${membership.action} for affiliate ${membership.affiliateId ?? "unknown"} (${event.type})`,
              );
            }
            break;
          }

          default:
            break;
        }

        const db = await getDb();
        if (!db) throw new Error("Database not available");
        await recordStripeWebhookEvent(event, {
          store: createDrizzleStripePaymentStore(db),
          links: createDbPaymentLinkContext(db),
          retrieveSessionLineItems,
        });
      } catch (err) {
        console.error("[Stripe Webhook] Handler error:", redactSecrets(err instanceof Error ? err.message : "Unknown error"));
        res.status(500).send("Internal server error");
        return;
      }

      res.json({ received: true });
    },
  );
}
