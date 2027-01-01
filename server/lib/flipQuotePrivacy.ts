/**
 * Admin-only commercial fields in Flip My Kitchen quote payloads.
 *
 * The React comparison hides these labels for non-admins, but hiding is not
 * enough: the project and quote responses used to include wholesale prices,
 * costs, margins and supplier names for every signed-in owner. Strip them on
 * the server before the payload leaves the API for anyone who is not an admin.
 */
const FLIP_ADMIN_QUOTE_FIELDS = new Set([
  "wholesalePriceUsd",
  "materialCostUsd",
  "totalCostUsd",
  "costUsd",
  "marginUsd",
  "marginPercent",
  "grossMarginPercent",
  "markupUsd",
  "markupPercent",
  "markupFloorPercent",
  "materialSubtotalUsd",
  "refaceCostUsd",
  "newKitchenCostUsd",
  "markupLabel",
  "supplierName",
]);

function redactValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value == null || typeof value !== "object") return value;
  if (value instanceof Date) return value;
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((entry) => redactValue(entry, seen));
  }
  const source = value as Record<string, unknown>;
  const redacted: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (FLIP_ADMIN_QUOTE_FIELDS.has(key)) continue;
    const next = redactValue(entry, seen);
    if (next !== undefined) redacted[key] = next;
  }
  return redacted;
}

/**
 * Admins get the complete payload. Everyone else gets a structurally identical
 * object without admin pricing fields, at any depth (options and designer
 * handoff). Inputs are never mutated.
 */
export function flipQuoteForViewer<T>(payload: T, isAdmin: boolean): T {
  if (isAdmin) return payload;
  return redactValue(payload, new WeakSet<object>()) as T;
}
