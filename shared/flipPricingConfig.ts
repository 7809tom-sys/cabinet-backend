/**
 * Admin-editable Flip My Kitchen pricing knobs.
 *
 * These values live outside the schema: `flip_feature_settings` has no JSON
 * column, so the server stores them in a private JSON object and falls back
 * to these defaults when nothing has been saved yet.
 *
 * Reface door/drawer/end-panel rates are Innovation (Eagle) planning
 * benchmarks. Innovations Custom Doors quotes by price column from cut lists,
 * so every per-sq-ft rate stays admin-editable.
 */

export const FLIP_DEFAULT_REFACE_MARGIN_PERCENT = 20;
export const FLIP_DEFAULT_NEW_KITCHEN_HOMEOWNER_MARKUP_PERCENT = 55;
export const FLIP_DEFAULT_NEW_KITCHEN_CONTRACTOR_MARGIN_PERCENT = 20;
export const FLIP_DEFAULT_REFACE_SUPPLIER_NAME = "Innovation (Eagle)";
export const FLIP_DEFAULT_NEW_KITCHEN_SUPPLIER_NAME = "RTA Catalog";
export const FLIP_DEFAULT_REFACE_MATERIAL_ID = "paint_grade_maple";
export const FLIP_MARGIN_PERCENT_MIN = 0;
export const FLIP_MARGIN_PERCENT_MAX = 80;
export const FLIP_MARKUP_PERCENT_MIN = 0;
export const FLIP_MARKUP_PERCENT_MAX = 200;
export const FLIP_REFACE_RATE_USD_MIN = 0;
export const FLIP_REFACE_RATE_USD_MAX = 500;
export const FLIP_REFACE_MIN_PIECE_SQFT_MIN = 0;
export const FLIP_REFACE_MIN_PIECE_SQFT_MAX = 20;
export const FLIP_INNOVATIONS_MIN_PIECE_SQFT = 1;

export type FlipRefaceMaterialGrade = "paint" | "stain";

export type FlipRefaceMaterial = {
  id: string;
  label: string;
  grade: FlipRefaceMaterialGrade;
  doorPerSqFtUsd: number;
  drawerFrontPerSqFtUsd: number;
  endPanelPerSqFtUsd: number;
  minPieceSqFt: number; // Innovations Custom Doors = 1 sq ft min per piece
  notes?: string;
};

export type FlipPricingConfig = {
  refaceMarginPercent: number;
  refaceSupplierName: string;
  newKitchenHomeownerMarkupPercent: number;
  newKitchenContractorMarginPercent: number;
  newKitchenSupplierName: string;
  refaceMaterials: FlipRefaceMaterial[];
  defaultRefaceMaterialId: string;
};

/**
 * Verified Innovations Custom Doors (Eagle, WI) species & materials with
 * Dec 2026 Wisconsin per-sq-ft planning benchmarks.
 */
export const FLIP_DEFAULT_REFACE_MATERIALS: readonly FlipRefaceMaterial[] = [
  {
    id: "paint_grade_maple",
    label: "Paint-Grade Hard Maple (MDF Center)",
    grade: "paint",
    doorPerSqFtUsd: 23.5,
    drawerFrontPerSqFtUsd: 18,
    endPanelPerSqFtUsd: 14,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
  {
    id: "mdf",
    label: "MDF (1-Piece CNC Paint Grade)",
    grade: "paint",
    doorPerSqFtUsd: 15,
    drawerFrontPerSqFtUsd: 12,
    endPanelPerSqFtUsd: 10,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
  {
    id: "red_oak",
    label: "Red Oak (Solid Wood)",
    grade: "stain",
    doorPerSqFtUsd: 17.95,
    drawerFrontPerSqFtUsd: 14.5,
    endPanelPerSqFtUsd: 12,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
  {
    id: "birch",
    label: "Birch (Solid Wood)",
    grade: "stain",
    doorPerSqFtUsd: 22,
    drawerFrontPerSqFtUsd: 17.5,
    endPanelPerSqFtUsd: 14,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
  {
    id: "white_oak",
    label: "White Oak (Solid Wood)",
    grade: "stain",
    doorPerSqFtUsd: 25.9,
    drawerFrontPerSqFtUsd: 20.5,
    endPanelPerSqFtUsd: 16.5,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
  {
    id: "hard_maple",
    label: "Hard Maple (Solid Wood)",
    grade: "stain",
    doorPerSqFtUsd: 26.51,
    drawerFrontPerSqFtUsd: 21,
    endPanelPerSqFtUsd: 17,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
  {
    id: "cherry",
    label: "Cherry (Solid Wood)",
    grade: "stain",
    doorPerSqFtUsd: 28,
    drawerFrontPerSqFtUsd: 22,
    endPanelPerSqFtUsd: 18,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
  {
    id: "walnut",
    label: "Walnut (Solid Wood)",
    grade: "stain",
    doorPerSqFtUsd: 29.9,
    drawerFrontPerSqFtUsd: 23.5,
    endPanelPerSqFtUsd: 19,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
  {
    id: "rift_white_oak",
    label: "Rift-Sawn White Oak (Solid Wood)",
    grade: "stain",
    doorPerSqFtUsd: 29.95,
    drawerFrontPerSqFtUsd: 23.5,
    endPanelPerSqFtUsd: 19,
    minPieceSqFt: FLIP_INNOVATIONS_MIN_PIECE_SQFT,
  },
];

function cloneRefaceMaterial(material: FlipRefaceMaterial): FlipRefaceMaterial {
  return {
    id: material.id,
    label: material.label,
    grade: material.grade,
    doorPerSqFtUsd: material.doorPerSqFtUsd,
    drawerFrontPerSqFtUsd: material.drawerFrontPerSqFtUsd,
    endPanelPerSqFtUsd: material.endPanelPerSqFtUsd,
    minPieceSqFt: material.minPieceSqFt,
    ...(material.notes ? { notes: material.notes } : {}),
  };
}

export function cloneFlipDefaultRefaceMaterials(): FlipRefaceMaterial[] {
  return FLIP_DEFAULT_REFACE_MATERIALS.map(cloneRefaceMaterial);
}

export const FLIP_DEFAULT_PRICING_CONFIG: FlipPricingConfig = {
  refaceMarginPercent: FLIP_DEFAULT_REFACE_MARGIN_PERCENT,
  refaceSupplierName: FLIP_DEFAULT_REFACE_SUPPLIER_NAME,
  newKitchenHomeownerMarkupPercent: FLIP_DEFAULT_NEW_KITCHEN_HOMEOWNER_MARKUP_PERCENT,
  newKitchenContractorMarginPercent: FLIP_DEFAULT_NEW_KITCHEN_CONTRACTOR_MARGIN_PERCENT,
  newKitchenSupplierName: FLIP_DEFAULT_NEW_KITCHEN_SUPPLIER_NAME,
  refaceMaterials: cloneFlipDefaultRefaceMaterials(),
  defaultRefaceMaterialId: FLIP_DEFAULT_REFACE_MATERIAL_ID,
};

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed * 100) / 100));
}

function cleanName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().slice(0, 120);
  return trimmed || fallback;
}

function cleanId(value: unknown, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().slice(0, 80);
  return trimmed || fallback;
}

function cleanNotes(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, 500);
  return trimmed || undefined;
}

function isFlipRefaceMaterialGrade(value: unknown): value is FlipRefaceMaterialGrade {
  return value === "paint" || value === "stain";
}

function defaultMaterialById(id: string): FlipRefaceMaterial | undefined {
  return FLIP_DEFAULT_REFACE_MATERIALS.find((material) => material.id === id);
}

export function normalizeFlipRefaceMaterial(
  input: unknown,
  fallback?: FlipRefaceMaterial | null,
): FlipRefaceMaterial | null {
  if (!input || typeof input !== "object") return fallback ? cloneRefaceMaterial(fallback) : null;
  const record = input as Partial<FlipRefaceMaterial>;
  const id = cleanId(record.id, fallback?.id ?? "");
  if (!id) return fallback ? cloneRefaceMaterial(fallback) : null;
  const known = fallback ?? defaultMaterialById(id);
  const grade = isFlipRefaceMaterialGrade(record.grade)
    ? record.grade
    : known?.grade ?? "stain";
  const notes = cleanNotes(record.notes) ?? known?.notes;
  return {
    id,
    label: cleanName(record.label, known?.label ?? id),
    grade,
    doorPerSqFtUsd: clampNumber(
      record.doorPerSqFtUsd,
      known?.doorPerSqFtUsd ?? 0,
      FLIP_REFACE_RATE_USD_MIN,
      FLIP_REFACE_RATE_USD_MAX,
    ),
    drawerFrontPerSqFtUsd: clampNumber(
      record.drawerFrontPerSqFtUsd,
      known?.drawerFrontPerSqFtUsd ?? 0,
      FLIP_REFACE_RATE_USD_MIN,
      FLIP_REFACE_RATE_USD_MAX,
    ),
    endPanelPerSqFtUsd: clampNumber(
      record.endPanelPerSqFtUsd,
      known?.endPanelPerSqFtUsd ?? 0,
      FLIP_REFACE_RATE_USD_MIN,
      FLIP_REFACE_RATE_USD_MAX,
    ),
    minPieceSqFt: clampNumber(
      record.minPieceSqFt,
      known?.minPieceSqFt ?? FLIP_INNOVATIONS_MIN_PIECE_SQFT,
      FLIP_REFACE_MIN_PIECE_SQFT_MIN,
      FLIP_REFACE_MIN_PIECE_SQFT_MAX,
    ),
    ...(notes ? { notes } : {}),
  };
}

export function normalizeFlipRefaceMaterials(input: unknown): FlipRefaceMaterial[] {
  if (!Array.isArray(input) || input.length === 0) {
    return cloneFlipDefaultRefaceMaterials();
  }
  const byId = new Map<string, FlipRefaceMaterial>();
  for (const material of cloneFlipDefaultRefaceMaterials()) {
    byId.set(material.id, material);
  }
  for (const entry of input) {
    const id = entry && typeof entry === "object" ? cleanId((entry as Partial<FlipRefaceMaterial>).id) : "";
    const normalized = normalizeFlipRefaceMaterial(entry, id ? byId.get(id) ?? defaultMaterialById(id) : null);
    if (!normalized) continue;
    byId.set(normalized.id, normalized);
  }
  const defaults = cloneFlipDefaultRefaceMaterials();
  const ordered: FlipRefaceMaterial[] = [];
  const seen = new Set<string>();
  for (const material of defaults) {
    const next = byId.get(material.id);
    if (!next) continue;
    ordered.push(next);
    seen.add(next.id);
  }
  for (const material of Array.from(byId.values())) {
    if (seen.has(material.id)) continue;
    ordered.push(material);
  }
  return ordered.length > 0 ? ordered : cloneFlipDefaultRefaceMaterials();
}

export function resolveFlipRefaceMaterial(
  materials: readonly FlipRefaceMaterial[] | null | undefined,
  materialId?: string | null,
  defaultMaterialId: string = FLIP_DEFAULT_REFACE_MATERIAL_ID,
): FlipRefaceMaterial {
  const catalog = materials && materials.length > 0 ? materials : FLIP_DEFAULT_REFACE_MATERIALS;
  const requested = cleanId(materialId);
  const fallbackId = cleanId(defaultMaterialId, FLIP_DEFAULT_REFACE_MATERIAL_ID);
  return (
    catalog.find((material) => material.id === requested) ??
    catalog.find((material) => material.id === fallbackId) ??
    catalog.find((material) => material.id === FLIP_DEFAULT_REFACE_MATERIAL_ID) ??
    catalog[0] ??
    cloneFlipDefaultRefaceMaterials()[0]!
  );
}

export function normalizeFlipPricingConfig(input?: Partial<FlipPricingConfig> | null): FlipPricingConfig {
  const refaceMaterials = normalizeFlipRefaceMaterials(input?.refaceMaterials);
  const requestedDefault = cleanId(input?.defaultRefaceMaterialId, FLIP_DEFAULT_REFACE_MATERIAL_ID);
  const defaultRefaceMaterialId = refaceMaterials.some((material) => material.id === requestedDefault)
    ? requestedDefault
    : refaceMaterials.some((material) => material.id === FLIP_DEFAULT_REFACE_MATERIAL_ID)
      ? FLIP_DEFAULT_REFACE_MATERIAL_ID
      : refaceMaterials[0]?.id ?? FLIP_DEFAULT_REFACE_MATERIAL_ID;
  return {
    refaceMarginPercent: clampNumber(
      input?.refaceMarginPercent,
      FLIP_DEFAULT_REFACE_MARGIN_PERCENT,
      FLIP_MARGIN_PERCENT_MIN,
      FLIP_MARGIN_PERCENT_MAX,
    ),
    refaceSupplierName: cleanName(input?.refaceSupplierName, FLIP_DEFAULT_REFACE_SUPPLIER_NAME),
    newKitchenHomeownerMarkupPercent: clampNumber(
      input?.newKitchenHomeownerMarkupPercent,
      FLIP_DEFAULT_NEW_KITCHEN_HOMEOWNER_MARKUP_PERCENT,
      FLIP_MARKUP_PERCENT_MIN,
      FLIP_MARKUP_PERCENT_MAX,
    ),
    newKitchenContractorMarginPercent: clampNumber(
      input?.newKitchenContractorMarginPercent,
      FLIP_DEFAULT_NEW_KITCHEN_CONTRACTOR_MARGIN_PERCENT,
      FLIP_MARGIN_PERCENT_MIN,
      FLIP_MARGIN_PERCENT_MAX,
    ),
    newKitchenSupplierName: cleanName(input?.newKitchenSupplierName, FLIP_DEFAULT_NEW_KITCHEN_SUPPLIER_NAME),
    refaceMaterials,
    defaultRefaceMaterialId,
  };
}

/** Convert a gross-margin percent (20) into a sell multiplier (1.25). */
export function sellMultiplierFromGrossMarginPercent(marginPercent: number): number {
  const margin = clampNumber(marginPercent, 0, FLIP_MARGIN_PERCENT_MIN, FLIP_MARGIN_PERCENT_MAX) / 100;
  if (margin <= 0) return 1;
  if (margin >= 1) return 1;
  return 1 / (1 - margin);
}

/** Convert a markup percent (55) into a sell multiplier (1.55). */
export function sellMultiplierFromMarkupPercent(markupPercent: number): number {
  const markup = clampNumber(markupPercent, 0, FLIP_MARKUP_PERCENT_MIN, FLIP_MARKUP_PERCENT_MAX) / 100;
  return Math.round((1 + markup) * 10000) / 10000;
}

export function markupBpsFromMultiplier(multiplier: number): number {
  return Math.round(multiplier * 10000);
}
