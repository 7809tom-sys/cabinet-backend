// ─── Cabinet hardware Value Packs ────────────────────────────────────────────
// A Value Pack is a shopper-facing bundle of one knob configuration and one
// pull configuration from the same Hardware Resources collection and finish.
// The pack is never a synthetic supplier SKU: every line keeps its exact
// vendor-product identity for purchasing, cost, and fulfillment. Only the
// per-unit sell price is reduced, so an order, PO, and commission audit can
// still read the real components.

export type HardwareValuePackTemplateId = "starter" | "kitchen" | "bath";
export type HardwareValuePackRole = "knob" | "pull";

export type HardwareValuePackTemplate = {
  id: HardwareValuePackTemplateId;
  name: string;
  blurb: string;
  knobQty: number;
  pullQty: number;
  discountBps: number;
};

export const HARDWARE_VALUE_PACK_TEMPLATES: readonly HardwareValuePackTemplate[] = [
  {
    id: "starter",
    name: "Starter Value Pack",
    blurb: "10 knobs + 5 pulls",
    knobQty: 10,
    pullQty: 5,
    discountBps: 1000,
  },
  {
    id: "kitchen",
    name: "Kitchen Value Pack",
    blurb: "25 knobs + 15 pulls",
    knobQty: 25,
    pullQty: 15,
    discountBps: 1000,
  },
  {
    id: "bath",
    name: "Bathroom Value Pack",
    blurb: "6 knobs + 4 pulls",
    knobQty: 6,
    pullQty: 4,
    discountBps: 1000,
  },
] as const;

export function hardwareValuePackTemplate(id: string | null | undefined): HardwareValuePackTemplate | null {
  const normalized = id?.trim().toLowerCase();
  if (!normalized) return null;
  return HARDWARE_VALUE_PACK_TEMPLATES.find((template) => template.id === normalized) ?? null;
}

export function isHardwareKnobProductType(productType: string | null | undefined): boolean {
  const type = productType?.trim().toLowerCase();
  return type === "knob" || type === "t-knob";
}

export function isHardwarePullProductType(productType: string | null | undefined): boolean {
  const type = productType?.trim().toLowerCase();
  return type === "pull" || type === "bar pull" || type === "cup pull" || type === "tab pull";
}

/**
 * Value Pack pricing is per unit and rounded once, so every cart line remains
 * an exact cent amount (`unit × qty`) and the advertised pack total is the sum
 * of its parts. No lump-sum discount needs to be allocated across lines.
 */
export function hardwareValuePackUnitPriceCents(
  regularUnitCents: number | null | undefined,
  discountBps: number,
): number | null {
  if (!Number.isFinite(regularUnitCents) || (regularUnitCents ?? 0) <= 0) return null;
  const bps = Number.isFinite(discountBps) ? Math.min(9000, Math.max(0, Math.round(discountBps))) : 0;
  const cents = Math.round((regularUnitCents! * (10000 - bps)) / 10000);
  return cents > 0 ? cents : null;
}

export type HardwareValuePackGroupLine = {
  valuePackId: string;
  valuePackTemplate: string | null | undefined;
  valuePackRole: HardwareValuePackRole | null | undefined;
  vendorProductId: number;
  qty: number;
  collection: string | null;
  finish: string | null;
  productType: string | null;
  regularUnitCents: number;
};

export type HardwareValuePackGroupValidation =
  | { ok: true; template: HardwareValuePackTemplate }
  | { ok: false; reason: string };

/**
 * Server-side guard for a pack assembled in the browser. The browser never
 * supplies a pack price: this function proves the group is exactly one knob and
 * one pull with the template's quantities, one shared collection/finish, and
 * current catalog identities. The caller then applies the template discount to
 * the server-read list prices.
 */
export function validateHardwareValuePackGroup(
  lines: readonly HardwareValuePackGroupLine[],
): HardwareValuePackGroupValidation {
  if (lines.length !== 2) return { ok: false, reason: "A Value Pack must contain exactly one knob line and one pull line." };
  const template = hardwareValuePackTemplate(lines[0]?.valuePackTemplate);
  if (!template) return { ok: false, reason: "That Value Pack is not recognized." };
  if (lines.some((line) => line.valuePackTemplate?.trim().toLowerCase() !== template.id)) {
    return { ok: false, reason: "Every line in a Value Pack must use the same pack type." };
  }
  if (lines.some((line) => !line.valuePackId?.trim())) {
    return { ok: false, reason: "A Value Pack line is missing its pack identity." };
  }
  if (new Set(lines.map((line) => line.vendorProductId)).size !== 2) {
    return { ok: false, reason: "A Value Pack needs two distinct products." };
  }
  const collection = lines[0]?.collection?.trim().toLowerCase() ?? "";
  const finish = lines[0]?.finish?.trim().toLowerCase() ?? "";
  if (!collection || !finish) {
    return { ok: false, reason: "A Value Pack needs a collection and a finish." };
  }
  if (lines.some((line) => line.collection?.trim().toLowerCase() !== collection
    || line.finish?.trim().toLowerCase() !== finish)) {
    return { ok: false, reason: "Both Value Pack products must share one collection and finish." };
  }
  const knobs = lines.filter((line) => line.valuePackRole === "knob");
  const pulls = lines.filter((line) => line.valuePackRole === "pull");
  if (knobs.length !== 1 || pulls.length !== 1) {
    return { ok: false, reason: "A Value Pack must contain one knob line and one pull line." };
  }
  const knob = knobs[0]!;
  const pull = pulls[0]!;
  if (!isHardwareKnobProductType(knob.productType) || !isHardwarePullProductType(pull.productType)) {
    return { ok: false, reason: "A Value Pack must pair a knob with a pull." };
  }
  if (knob.qty !== template.knobQty || pull.qty !== template.pullQty) {
    return { ok: false, reason: `This Value Pack needs ${template.knobQty} knobs and ${template.pullQty} pulls.` };
  }
  if (lines.some((line) => !Number.isFinite(line.regularUnitCents) || line.regularUnitCents <= 0)) {
    return { ok: false, reason: "A current price is unavailable for a Value Pack product." };
  }
  return { ok: true, template };
}
