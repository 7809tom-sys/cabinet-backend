/**
 * What the homeowner's installation document (public share link) may contain.
 *
 * The contractor's markup is his business: the homeowner sees prices, never
 * how they were built. So the markup is folded into the line totals (the lines
 * still add up to the subtotal and total the homeowner pays), and unit rates,
 * markup, internal ids, the share token and the contractor/affiliate/deal links
 * are never sent. "Customer-facing notes" are sent; the panel labels them so.
 */
type StoredLine = { description?: unknown; quantity?: unknown; costType?: unknown; lineTotal?: unknown };

type StoredEstimate = {
  roomType: string;
  status: string;
  customerName: string | null;
  customerEmail: string | null;
  cabinetBreakdown: unknown;
  orderRequestId: number | null;
  notes: string | null;
  lineItems: unknown;
  subtotal: string | number;
  markupAmount: string | number;
  taxAmount: string | number;
  totalAmount: string | number;
};

export type CustomerInstallationLine = {
  description: string;
  quantity: number;
  costType: "labor" | "material";
  lineTotal: number;
};

export type CustomerInstallationDocument = {
  roomType: string;
  status: string;
  customerName: string | null;
  customerEmail: string | null;
  cabinetBreakdown: unknown;
  orderRequestId: number | null;
  notes: string | null;
  lineItems: CustomerInstallationLine[];
  /** Sum of the lines shown, markup included. */
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
};

const toCents = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export function customerInstallationDocument(estimate: StoredEstimate): CustomerInstallationDocument {
  const stored = (Array.isArray(estimate.lineItems) ? estimate.lineItems : []) as StoredLine[];
  const baseCents = stored.map((line) => Math.max(0, toCents(line.lineTotal)));
  const baseTotal = baseCents.reduce((sum, cents) => sum + cents, 0);
  const shownTotal = baseTotal + Math.max(0, toCents(estimate.markupAmount));

  // Spread the markup across the lines in proportion to each line, in cents,
  // then put any rounding cent on the largest line so the lines sum exactly.
  const shownCents = baseCents.map((cents) => (baseTotal > 0 ? Math.round((cents * shownTotal) / baseTotal) : 0));
  const drift = shownTotal - shownCents.reduce((sum, cents) => sum + cents, 0);
  if (drift !== 0 && shownCents.length > 0) {
    const largest = baseCents.indexOf(Math.max(...baseCents));
    shownCents[largest] += drift;
  }

  const lineItems = stored.map((line, index) => ({
    description: String(line.description ?? ""),
    quantity: Number(line.quantity) || 0,
    costType: line.costType === "material" ? "material" as const : "labor" as const,
    lineTotal: shownCents[index] / 100,
  }));

  return {
    roomType: estimate.roomType,
    status: estimate.status,
    customerName: estimate.customerName,
    customerEmail: estimate.customerEmail,
    cabinetBreakdown: estimate.cabinetBreakdown ?? null,
    orderRequestId: estimate.orderRequestId,
    notes: estimate.notes,
    lineItems,
    subtotal: shownTotal / 100,
    taxAmount: toCents(estimate.taxAmount) / 100,
    totalAmount: toCents(estimate.totalAmount) / 100,
  };
}
