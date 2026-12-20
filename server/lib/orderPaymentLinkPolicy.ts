import type { AffiliateAccess } from "@shared/affiliateResolution";

/**
 * Who may create and email a payment link for one order.
 *
 * Old Guys Cabinetry admins may act on any order. An affiliate may act only on an
 * order placed through the store they own; a hired team member is refused even
 * with CRM access, because the link collects the store's customer payment.
 * A house order (no store) stays admin-only.
 */
export function canSendOrderPaymentLink(input: {
  userRole: string;
  orderAffiliateId: number | null;
  access: Pick<AffiliateAccess, "affiliateId" | "isOwner"> | null;
}): boolean {
  if (input.userRole === "admin") return true;
  if (input.orderAffiliateId == null) return false;
  if (!input.access?.isOwner) return false;
  return input.access.affiliateId === input.orderAffiliateId;
}
