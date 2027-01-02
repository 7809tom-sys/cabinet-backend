/**
 * Multi-Unit Builder — quantity, container and status rules.
 *
 * One floor plan is designed once and multiplied by the number of units that
 * use it. Every cabinet line is keyed by the platform master cabinet code; a
 * factory's own SKU is substituted only when that factory's build list is
 * exported or sent. Nothing in this module contains a price.
 *
 * The same file is kept in cabinet-backend/shared and cabinet-frontend/shared.
 */

/**
 * Rollout gate. While true, only the Old Guys Cabinetry admin role can open or use
 * Multi-Unit Builder. Flip this one flag in both shared copies when the feature
 * is ready for builder accounts. The entry links, Designer button, page gate
 * and API all read this helper.
 */
export const MULTI_UNIT_BUILDER_ADMIN_ONLY = true;

export function canUseMultiUnitBuilder(role: string | null | undefined): boolean {
  return !MULTI_UNIT_BUILDER_ADMIN_ONLY || role === "admin";
}

export const MULTI_UNIT_PROJECT_STATUSES = [
  "designing",
  "quote_requested",
  "price_agreed",
  "sample_in_production",
  "sample_shipped",
  "sample_approved",
  "released_to_production",
] as const;

export type MultiUnitProjectStatus = (typeof MULTI_UNIT_PROJECT_STATUSES)[number];

export const MULTI_UNIT_STATUS_LABELS: Record<MultiUnitProjectStatus, string> = {
  designing: "Designing",
  quote_requested: "Quote requested",
  price_agreed: "Price agreed",
  sample_in_production: "Sample in production",
  sample_shipped: "Sample shipped",
  sample_approved: "Sample approved",
  released_to_production: "Released to production",
};

export const MULTI_UNIT_SAMPLE_STATUSES = [
  "none",
  "in_production",
  "shipped",
  "approved",
  "rejected",
] as const;

export type MultiUnitSampleStatus = (typeof MULTI_UNIT_SAMPLE_STATUSES)[number];

export const MULTI_UNIT_SAMPLE_STATUS_LABELS: Record<MultiUnitSampleStatus, string> = {
  none: "Not requested",
  in_production: "Sample in production",
  shipped: "Sample shipped",
  approved: "Sample approved",
  rejected: "Sample rejected — revise finish or door style",
};

export const MULTI_UNIT_ROOM_TYPES = [
  "Kitchen",
  "Bathroom",
  "Laundry",
  "Closets",
  "Vanity",
  "Hotel room",
  "Suite",
  "Room furniture",
  "Other",
] as const;

export const MULTI_UNIT_PROJECT_TYPES = [
  "apartment",
  "hotel",
  "mixed_use",
  "other",
  "bathroom_builder",
] as const;

export type MultiUnitProjectType = (typeof MULTI_UNIT_PROJECT_TYPES)[number];

export type MultiUnitDefaultRoom = {
  name: string;
  roomType: string;
};

/**
 * The room designs every new floor plan starts with. A Bathroom builder plan
 * opens the existing Bathroom Designer for both of its seeded rooms; it does
 * not introduce a second bathroom designer.
 */
export function defaultMultiUnitRoomsFor(projectType: string): MultiUnitDefaultRoom[] {
  if (projectType === "hotel") {
    return [
      { name: "Bathroom", roomType: "Bathroom" },
      { name: "Vanity", roomType: "Vanity" },
      { name: "Closets", roomType: "Closets" },
      { name: "Room furniture", roomType: "Room furniture" },
    ];
  }
  if (projectType === "bathroom_builder") {
    return [
      { name: "Bathroom", roomType: "Bathroom" },
      { name: "Vanity", roomType: "Vanity" },
    ];
  }
  return [
    { name: "Kitchen", roomType: "Kitchen" },
    { name: "Bathroom", roomType: "Bathroom" },
    { name: "Laundry", roomType: "Laundry" },
    { name: "Closets", roomType: "Closets" },
  ];
}

export const MULTI_UNIT_FINISH_TYPES = ["paint", "stain"] as const;
export type MultiUnitFinishType = (typeof MULTI_UNIT_FINISH_TYPES)[number];
export type MultiUnitFinishStandard = "sherwin-williams" | "minwax";

export function finishStandardFor(finishType: MultiUnitFinishType): MultiUnitFinishStandard {
  return finishType === "stain" ? "minwax" : "sherwin-williams";
}

export function finishStandardLabel(finishType: MultiUnitFinishType): string {
  return finishType === "stain" ? "Minwax" : "Sherwin-Williams";
}

export const MULTI_UNIT_ASSEMBLY_TYPES = ["flat_packed", "assembled"] as const;
export type MultiUnitAssemblyType = (typeof MULTI_UNIT_ASSEMBLY_TYPES)[number];

/** Tom's working number for flat-packed RTA cabinets per shipping container. */
export const MULTI_UNIT_DEFAULT_CABINETS_PER_CONTAINER = 700;

export const MULTI_UNIT_QUOTE_KINDS = ["factory", "countertop", "hardware", "pelican"] as const;
export type MultiUnitQuoteKind = (typeof MULTI_UNIT_QUOTE_KINDS)[number];

export const MULTI_UNIT_PARTNER_TYPES = [
  "factory",
  "countertop_fabricator",
  "hardware_supplier",
  "pelican",
  "other",
] as const;
export type MultiUnitPartnerType = (typeof MULTI_UNIT_PARTNER_TYPES)[number];

export const MULTI_UNIT_QUOTE_STATUSES = ["draft", "sent", "responded", "accepted", "declined", "cancelled"] as const;
export type MultiUnitQuoteStatus = (typeof MULTI_UNIT_QUOTE_STATUSES)[number];

export interface MultiUnitProductRef {
  id: string;
  name: string;
  code?: string | null;
  category?: string | null;
  subCategory?: string | null;
  size?: string | null;
}

export const MULTI_UNIT_BATHROOM_FIXTURE_KIND_LABELS = {
  toilet: "Toilet",
  bidet: "Bidet",
  bathtub: "Bathtub",
  "tub-door": "Tub door",
  "tub-filler": "Tub filler",
  "shower-door": "Shower door",
  "shower-surround": "Shower surround",
  "shower-pan": "Shower pan",
  "shower-system": "Shower system",
  "shower-niche": "Shower niche",
  "soap-tray": "Soap tray",
  other: "Bathroom fixture",
} as const;

export type MultiUnitBathroomFixtureKind = keyof typeof MULTI_UNIT_BATHROOM_FIXTURE_KIND_LABELS;

export function bathroomFixtureKindLabel(kind: string | null | undefined): string {
  const key = String(kind ?? "").trim().toLowerCase();
  return (MULTI_UNIT_BATHROOM_FIXTURE_KIND_LABELS as Record<string, string>)[key] ?? "Bathroom fixture";
}

/** A Pelican bathroom fixture as placed in the existing Bathroom Designer. */
export interface MultiUnitBathroomFixtureLine {
  product: MultiUnitProductRef;
  kind: string;
  quantity: number;
}

/**
 * Group the same fixture product/type across room designs. Quantities stay at
 * the room-design level; callers multiply by plan unit counts where needed.
 */
export function mergeMultiUnitBathroomFixtures(
  lines: readonly MultiUnitBathroomFixtureLine[] | null | undefined,
): MultiUnitBathroomFixtureLine[] {
  const byKey = new Map<string, MultiUnitBathroomFixtureLine>();
  for (const line of lines ?? []) {
    if (!line || !line.product) continue;
    const quantity = Math.floor(Number(line.quantity) || 0);
    if (quantity <= 0) continue;
    const id = String(line.product.id ?? "").trim();
    const code = String(line.product.code ?? "").trim();
    if (!id && !code) continue;
    const kind = String(line.kind ?? "").trim().toLowerCase() || "other";
    const key = `${kind}|${id || code}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.quantity += quantity;
      if (!existing.product.name) existing.product.name = String(line.product.name ?? "").trim();
    } else {
      byKey.set(key, {
        kind,
        quantity,
        product: {
          id: id || code,
          name: String(line.product.name ?? "").trim() || id || code,
          code: code || null,
          category: line.product.category ?? null,
          subCategory: line.product.subCategory ?? null,
          size: line.product.size ?? null,
        },
      });
    }
  }
  const kindOrder = Object.keys(MULTI_UNIT_BATHROOM_FIXTURE_KIND_LABELS) as MultiUnitBathroomFixtureKind[];
  const orderOf = (kind: string) => {
    const index = kindOrder.indexOf(kind as MultiUnitBathroomFixtureKind);
    return index >= 0 ? index : kindOrder.length;
  };
  return Array.from(byKey.values()).sort((a, b) =>
    (orderOf(a.kind) - orderOf(b.kind))
    || a.product.name.localeCompare(b.product.name)
    || String(a.product.code ?? "").localeCompare(String(b.product.code ?? "")));
}

export interface MultiUnitProjectFinish {
  finishType: MultiUnitFinishType;
  finishCode: string | null;
  finishName: string | null;
  finishHex?: string | null;
  doorStyleId: number | null;
  doorStyleName?: string | null;
  woodSpecies?: string | null;
}

export interface MultiUnitPlanItem {
  masterCode: string;
  description?: string | null;
  quantity: number;
}

/**
 * Takeoff from one designed floor plan, before multiplying by its unit count.
 * Slabs are counted by the Designer's existing whole-slab fitter; the final
 * fabricator quote confirms the real slab order.
 */
export interface MultiUnitPlanTakeoff {
  countertopSqFt?: number | null;
  countertopSlabs?: number | null;
  countertopLinearFeet?: number | null;
  backsplashSqFt?: number | null;
  sinkCount?: number | null;
  faucetCount?: number | null;
  flooringSqFt?: number | null;
  hardwareKnobs?: number | null;
  hardwarePulls?: number | null;
  hardwareCupPulls?: number | null;
}

export interface MultiUnitPlanInput {
  id: number;
  name: string;
  roomType: string;
  unitCount: number;
  items: MultiUnitPlanItem[];
  takeoff?: MultiUnitPlanTakeoff | null;
  /** Bathroom fixtures placed in this plan's room designs, before unit multiplication. */
  bathroomFixtures?: MultiUnitBathroomFixtureLine[] | null;
}

export interface MultiUnitBatchAllocation {
  floorPlanId: number;
  units: number;
}

export interface MultiUnitBatchInput {
  id: number | string;
  name: string;
  finishColorCode?: string | null;
  finishName?: string | null;
  finishHex?: string | null;
  doorStyleId?: number | null;
  doorStyleName?: string | null;
  countertopProduct?: MultiUnitProductRef | null;
  allocations?: MultiUnitBatchAllocation[];
}

export interface MultiUnitContainerConfig {
  /** Defaults to 700 for flat-packed RTA cabinets. */
  flatPackCabinetsPerContainer?: number | null;
  /** Deliberately unset until a factory confirms it. Never guessed here. */
  assembledCabinetsPerContainer?: number | null;
  minimumContainers?: number | null;
}

export interface MultiUnitRollupInput {
  project: {
    totalUnitCount: number;
    finish: MultiUnitProjectFinish;
    assembly: MultiUnitAssemblyType;
    countertopProduct?: MultiUnitProductRef | null;
    hardwarePull?: MultiUnitProductRef | null;
    hardwareKnob?: MultiUnitProductRef | null;
    container?: MultiUnitContainerConfig | null;
  };
  plans: MultiUnitPlanInput[];
  batches?: MultiUnitBatchInput[];
  /** Optional catalog lookup. W-1530 and W-15-30 must return the same code. */
  resolveCode?: ((code: string | null | undefined) => string) | null;
}

export interface MultiUnitRollupLine {
  masterCode: string;
  codeKey: string;
  description: string | null;
  quantity: number;
}

export interface MultiUnitBatchRollup {
  id: number | string;
  name: string;
  isDefault: boolean;
  unitsByPlan: Record<string, number>;
  totalUnits: number;
  finishType: MultiUnitFinishType;
  finishStandard: MultiUnitFinishStandard;
  finishCode: string | null;
  finishName: string | null;
  finishHex: string | null;
  doorStyleId: number | null;
  doorStyleName: string | null;
  countertopProduct: MultiUnitProductRef | null;
  lines: MultiUnitRollupLine[];
  totalCabinets: number;
  countertopSqFt: number;
  countertopSlabs: number;
  countertopLinearFeet: number;
  bathroomFixtures: MultiUnitBathroomFixtureLine[];
  bathroomFixtureCount: number;
}

export interface MultiUnitCountertopTotal {
  product: MultiUnitProductRef | null;
  squareFeet: number;
  slabs: number;
  linearFeet: number;
  percentOfUnits: number;
}

export interface MultiUnitHardwareTotal {
  item: MultiUnitProductRef | null;
  quantity: number;
  pieces: {
    knobs: number;
    pulls: number;
    cupPulls: number;
  };
}

export interface MultiUnitContainerEstimate {
  basis: "flat_packed" | "assembled" | "unset";
  cabinetsPerContainer: number | null;
  containers: number | null;
  minimumContainers: number;
  minimumCabinets: number | null;
  meetsMinimum: boolean;
  isEstimate: true;
  note: string;
}

export interface MultiUnitRollup {
  plans: Array<{
    id: number;
    name: string;
    roomType: string;
    unitCount: number;
    cabinetCount: number;
    countertopSqFt: number;
    countertopSlabs: number;
    backsplashSqFt: number;
    flooringSqFt: number;
    sinkCount: number;
    faucetCount: number;
    hardwareKnobs: number;
    hardwarePulls: number;
    hardwareCupPulls: number;
    bathroomFixtures: MultiUnitBathroomFixtureLine[];
    bathroomFixtureCount: number;
  }>;
  batches: MultiUnitBatchRollup[];
  cabinetTotals: MultiUnitRollupLine[];
  totalCabinets: number;
  designedUnits: number;
  targetUnits: number;
  finish: MultiUnitProjectFinish;
  countertopTotals: MultiUnitCountertopTotal[];
  totalCountertopSqFt: number;
  totalCountertopSlabs: number;
  totalCountertopLinearFeet: number;
  backsplashSqFt: number;
  sinkCount: number;
  faucetCount: number;
  flooringSqFt: number;
  hardwareKnobs: number;
  hardwarePulls: number;
  hardwareCupPulls: number;
  hardwareTotals: MultiUnitHardwareTotal[];
  bathroomFixtures: MultiUnitBathroomFixtureLine[];
  bathroomFixtureCount: number;
  container: MultiUnitContainerEstimate;
  issues: string[];
}

/** Uppercase and strip separators so W-1530 and W-15-30 share one key. */
export function normalizeMultiUnitCode(value: string | null | undefined): string {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function positive(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function round(value: number, places = 2): number {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function normalizedAllocations(batch: MultiUnitBatchInput): MultiUnitBatchAllocation[] {
  return (batch.allocations ?? [])
    .map((allocation) => ({ floorPlanId: Number(allocation.floorPlanId), units: Math.floor(Number(allocation.units) || 0) }))
    .filter((allocation) => Number.isFinite(allocation.floorPlanId) && allocation.units > 0);
}

function makeBatch(
  input: {
    id: number | string;
    name: string;
    isDefault: boolean;
    finish: MultiUnitProjectFinish;
    countertopProduct: MultiUnitProductRef | null;
    unitsByPlan: Map<number, number>;
    allocations: Record<string, number>;
  },
  plans: MultiUnitPlanInput[],
  resolve: (code: string | null | undefined) => string,
  issues: string[],
): MultiUnitBatchRollup {
  const byCode = new Map<string, MultiUnitRollupLine>();
  let totalCabinets = 0;
  let totalUnits = 0;
  let countertopSqFt = 0;
  let countertopSlabs = 0;
  let countertopLinearFeet = 0;
  const fixtureLines: MultiUnitBathroomFixtureLine[] = [];

  for (const plan of plans) {
    const units = input.unitsByPlan.get(plan.id) ?? 0;
    if (units <= 0) continue;
    totalUnits += units;
    for (const item of plan.items) {
      const quantity = Math.floor(Number(item.quantity) || 0);
      if (quantity <= 0) continue;
      const resolved = resolve(item.masterCode) || String(item.masterCode ?? "").trim();
      const codeKey = normalizeMultiUnitCode(resolved);
      if (!codeKey) continue;
      const line = byCode.get(codeKey);
      if (line) {
        line.quantity += quantity * units;
      } else {
        byCode.set(codeKey, {
          masterCode: resolved,
          codeKey,
          description: item.description ?? null,
          quantity: quantity * units,
        });
      }
      totalCabinets += quantity * units;
    }
    const takeoff = plan.takeoff ?? {};
    countertopSqFt += positive(takeoff.countertopSqFt) * units;
    countertopSlabs += positive(takeoff.countertopSlabs) * units;
    countertopLinearFeet += positive(takeoff.countertopLinearFeet) * units;
    for (const fixture of plan.bathroomFixtures ?? []) {
      const quantity = Math.floor(Number(fixture.quantity) || 0) * units;
      if (quantity > 0) fixtureLines.push({ ...fixture, quantity });
    }
  }
  const bathroomFixtures = mergeMultiUnitBathroomFixtures(fixtureLines);

  return {
    id: input.id,
    name: input.name,
    isDefault: input.isDefault,
    unitsByPlan: input.allocations,
    totalUnits,
    finishType: input.finish.finishType,
    finishStandard: finishStandardFor(input.finish.finishType),
    finishCode: input.finish.finishCode,
    finishName: input.finish.finishName,
    finishHex: input.finish.finishHex ?? null,
    doorStyleId: input.finish.doorStyleId,
    doorStyleName: input.finish.doorStyleName ?? null,
    countertopProduct: input.countertopProduct,
    lines: Array.from(byCode.values()).sort((a, b) => a.codeKey.localeCompare(b.codeKey)),
    totalCabinets,
    countertopSqFt: round(countertopSqFt, 2),
    countertopSlabs: Math.round(countertopSlabs),
    countertopLinearFeet: round(countertopLinearFeet, 2),
    bathroomFixtures,
    bathroomFixtureCount: bathroomFixtures.reduce((sum, fixture) => sum + fixture.quantity, 0),
  };
}

/**
 * Compute the full roll-up. Unit counts belong to floor plans only; a finish
 * batch may assign some of a floor plan's units to another finish or door
 * style. Whatever a batch does not assign uses the project finish.
 */
export function computeMultiUnitRollup(input: MultiUnitRollupInput): MultiUnitRollup {
  const issues: string[] = [];
  const plans = (input.plans ?? []).map((plan) => ({
    ...plan,
    unitCount: Math.max(0, Math.floor(Number(plan.unitCount) || 0)),
    items: (plan.items ?? []).filter((item) => Number(item.quantity) > 0 && String(item.masterCode ?? "").trim()),
    bathroomFixtures: mergeMultiUnitBathroomFixtures(plan.bathroomFixtures ?? []),
  }));
  const byPlanId = new Map(plans.map((plan) => [plan.id, plan]));
  const targetUnits = Math.max(0, Math.floor(Number(input.project.totalUnitCount) || 0));
  const designedUnits = plans.reduce((sum, plan) => sum + plan.unitCount, 0);
  if (targetUnits > 0 && designedUnits > targetUnits) {
    issues.push(`Floor-plan unit counts total ${designedUnits}, which is more than the project's ${targetUnits} units.`);
  }
  if (targetUnits > 0 && designedUnits < targetUnits) {
    issues.push(`${targetUnits - designedUnits} project unit${targetUnits - designedUnits === 1 ? " is" : "s are"} not yet assigned to a floor plan.`);
  }

  const resolve = input.resolveCode ?? ((code: string | null | undefined) => String(code ?? "").trim());
  const remainingByPlan = new Map(plans.map((plan) => [plan.id, plan.unitCount]));
  const batchUse = new Map<number | string, Map<number, number>>();
  for (const batch of input.batches ?? []) {
    const use = new Map<number, number>();
    for (const allocation of normalizedAllocations(batch)) {
      if (!byPlanId.has(allocation.floorPlanId)) {
        issues.push(`Batch "${batch.name}" refers to a floor plan that no longer exists.`);
        continue;
      }
      const remaining = remainingByPlan.get(allocation.floorPlanId) ?? 0;
      if (allocation.units > remaining) {
        issues.push(
          `Batch "${batch.name}" assigns ${allocation.units} units to "${byPlanId.get(allocation.floorPlanId)!.name}", but only ${remaining} remain after earlier batches.`,
        );
      }
      const accepted = Math.min(allocation.units, remaining);
      if (accepted > 0) {
        use.set(allocation.floorPlanId, (use.get(allocation.floorPlanId) ?? 0) + accepted);
        remainingByPlan.set(allocation.floorPlanId, remaining - accepted);
      }
    }
    batchUse.set(batch.id, use);
  }

  const defaultUnits = new Map<number, number>();
  for (const plan of plans) defaultUnits.set(plan.id, remainingByPlan.get(plan.id) ?? 0);

  const batches: MultiUnitBatchRollup[] = [];
  const defaultUnitsRecord: Record<string, number> = {};
  for (const plan of plans) if (plan.unitCount > 0) defaultUnitsRecord[String(plan.id)] = defaultUnits.get(plan.id) ?? 0;
  batches.push(makeBatch(
    {
      id: "project-default",
      name: "Project finish",
      isDefault: true,
      finish: input.project.finish,
      countertopProduct: input.project.countertopProduct ?? null,
      unitsByPlan: defaultUnits,
      allocations: defaultUnitsRecord,
    },
    plans,
    resolve,
    issues,
  ));

  for (const batch of input.batches ?? []) {
    const use = batchUse.get(batch.id) ?? new Map<number, number>();
    const finish: MultiUnitProjectFinish = {
      finishType: input.project.finish.finishType,
      finishCode: batch.finishColorCode ?? input.project.finish.finishCode,
      finishName: batch.finishName ?? input.project.finish.finishName,
      finishHex: batch.finishHex ?? input.project.finish.finishHex ?? null,
      doorStyleId: batch.doorStyleId ?? input.project.finish.doorStyleId,
      doorStyleName: batch.doorStyleName ?? input.project.finish.doorStyleName ?? null,
      woodSpecies: input.project.finish.woodSpecies ?? null,
    };
    const allocations: Record<string, number> = {};
    use.forEach((units, planId) => {
      allocations[String(planId)] = units;
    });
    batches.push(makeBatch(
      {
        id: batch.id,
        name: batch.name,
        isDefault: false,
        finish,
        countertopProduct: batch.countertopProduct ?? input.project.countertopProduct ?? null,
        unitsByPlan: use,
        allocations,
      },
      plans,
      resolve,
      issues,
    ));
  }

  // Cabinet totals across every batch, keyed by the one master code.
  const totals = new Map<string, MultiUnitRollupLine>();
  for (const batch of batches) {
    for (const line of batch.lines) {
      const existing = totals.get(line.codeKey);
      if (existing) existing.quantity += line.quantity;
      else totals.set(line.codeKey, { ...line });
    }
  }
  const cabinetTotals = Array.from(totals.values()).sort((a, b) => a.codeKey.localeCompare(b.codeKey));
  const totalCabinets = cabinetTotals.reduce((sum, line) => sum + line.quantity, 0);

  // Countertop slabs and square footage, pooled by the selected product. A
  // batch's countertop override applies to that batch's units only.
  const countertopMap = new Map<string, MultiUnitCountertopTotal & { units: number }>();
  const unitsPerPlan = Math.max(1, designedUnits);
  for (const batch of batches) {
    const product = batch.countertopProduct;
    const key = product?.id ? `p:${product.id}` : "unassigned";
    const existing = countertopMap.get(key) ?? {
      product,
      squareFeet: 0,
      slabs: 0,
      linearFeet: 0,
      percentOfUnits: 0,
      units: 0,
    };
    existing.squareFeet += batch.countertopSqFt;
    existing.slabs += batch.countertopSlabs;
    existing.linearFeet += batch.countertopLinearFeet;
    existing.units += batch.totalUnits;
    countertopMap.set(key, existing);
  }
  const countertopTotals = Array.from(countertopMap.values())
    .filter((entry) => entry.units > 0 || entry.squareFeet > 0)
    .map(({ units, ...entry }) => ({
      ...entry,
      squareFeet: round(entry.squareFeet, 2),
      slabs: Math.round(entry.slabs),
      linearFeet: round(entry.linearFeet, 2),
      percentOfUnits: unitsPerPlan > 0 ? round((units / unitsPerPlan) * 100, 1) : 0,
    }))
    .sort((a, b) => (b.slabs - a.slabs) || b.squareFeet - a.squareFeet);
  const totalCountertopSqFt = round(countertopTotals.reduce((sum, entry) => sum + entry.squareFeet, 0), 2);
  const totalCountertopSlabs = countertopTotals.reduce((sum, entry) => sum + entry.slabs, 0);
  const totalCountertopLinearFeet = round(countertopTotals.reduce((sum, entry) => sum + entry.linearFeet, 0), 2);

  let backsplashSqFt = 0;
  let sinkCount = 0;
  let faucetCount = 0;
  let flooringSqFt = 0;
  let hardwareKnobs = 0;
  let hardwarePulls = 0;
  let hardwareCupPulls = 0;
  let planCountertopSqFt = 0;
  let planCountertopSlabs = 0;
  for (const plan of plans) {
    const takeoff = plan.takeoff ?? {};
    backsplashSqFt += positive(takeoff.backsplashSqFt) * plan.unitCount;
    sinkCount += positive(takeoff.sinkCount) * plan.unitCount;
    faucetCount += positive(takeoff.faucetCount) * plan.unitCount;
    flooringSqFt += positive(takeoff.flooringSqFt) * plan.unitCount;
    hardwareKnobs += positive(takeoff.hardwareKnobs) * plan.unitCount;
    hardwarePulls += positive(takeoff.hardwarePulls) * plan.unitCount;
    hardwareCupPulls += positive(takeoff.hardwareCupPulls) * plan.unitCount;
    planCountertopSqFt += positive(takeoff.countertopSqFt) * plan.unitCount;
    planCountertopSlabs += positive(takeoff.countertopSlabs) * plan.unitCount;
  }

  const hardwareTotals: MultiUnitHardwareTotal[] = [
    {
      item: input.project.hardwareKnob ?? null,
      quantity: Math.round(hardwareKnobs),
      pieces: { knobs: Math.round(hardwareKnobs), pulls: 0, cupPulls: 0 },
    },
    {
      item: input.project.hardwarePull ?? null,
      quantity: Math.round(hardwarePulls + hardwareCupPulls),
      pieces: { knobs: 0, pulls: Math.round(hardwarePulls), cupPulls: Math.round(hardwareCupPulls) },
    },
  ].filter((entry) => entry.quantity > 0 || entry.item != null);

  const bathroomFixtures = mergeMultiUnitBathroomFixtures(plans.flatMap((plan) =>
    (plan.bathroomFixtures ?? []).map((fixture) => ({
      ...fixture,
      quantity: fixture.quantity * plan.unitCount,
    }))));
  const bathroomFixtureCount = bathroomFixtures.reduce((sum, fixture) => sum + fixture.quantity, 0);

  const capacity = input.project.container;
  const minimumContainers = Math.max(1, Math.floor(Number(capacity?.minimumContainers) || 1));
  let basis: MultiUnitContainerEstimate["basis"];
  let cabinetsPerContainer: number | null = null;
  let note: string;
  if (input.project.assembly === "assembled") {
    const assembled = positive(capacity?.assembledCabinetsPerContainer);
    if (assembled > 0) {
      basis = "assembled";
      cabinetsPerContainer = assembled;
      note = `Estimate only: ${assembled} assembled cabinets per container, confirmed per factory.`;
    } else {
      basis = "unset";
      note = "Container count for assembled cabinets is not set. Add the factory's assembled capacity before a container count can be shown.";
    }
  } else {
    basis = "flat_packed";
    cabinetsPerContainer = positive(capacity?.flatPackCabinetsPerContainer) || MULTI_UNIT_DEFAULT_CABINETS_PER_CONTAINER;
    note = `Estimate only: about ${cabinetsPerContainer} flat-packed RTA cabinets per container (working number). The factory or shipper confirms the real count.`;
  }
  const containers = cabinetsPerContainer ? Math.ceil(totalCabinets / cabinetsPerContainer) : null;
  const minimumCabinets = cabinetsPerContainer ? cabinetsPerContainer * minimumContainers : null;
  if (cabinetsPerContainer && totalCabinets > 0 && totalCabinets < (minimumCabinets ?? 0)) {
    issues.push(`The order is below the ${minimumContainers}-container minimum (${minimumCabinets} cabinets at the current estimate) and cannot be sent for quote yet.`);
  }

  return {
    plans: plans.map((plan) => {
      const takeoff = plan.takeoff ?? {};
      return {
        id: plan.id,
        name: plan.name,
        roomType: plan.roomType,
        unitCount: plan.unitCount,
        cabinetCount: plan.items.reduce((sum, item) => sum + Math.max(0, Math.floor(Number(item.quantity) || 0)), 0),
        countertopSqFt: round(positive(takeoff.countertopSqFt), 2),
        countertopSlabs: Math.round(positive(takeoff.countertopSlabs)),
        backsplashSqFt: round(positive(takeoff.backsplashSqFt), 2),
        flooringSqFt: round(positive(takeoff.flooringSqFt), 2),
        sinkCount: Math.round(positive(takeoff.sinkCount)),
        faucetCount: Math.round(positive(takeoff.faucetCount)),
        hardwareKnobs: Math.round(positive(takeoff.hardwareKnobs)),
        hardwarePulls: Math.round(positive(takeoff.hardwarePulls)),
        hardwareCupPulls: Math.round(positive(takeoff.hardwareCupPulls)),
        bathroomFixtures: plan.bathroomFixtures ?? [],
        bathroomFixtureCount: (plan.bathroomFixtures ?? []).reduce((sum, fixture) => sum + fixture.quantity, 0),
      };
    }),
    batches,
    cabinetTotals,
    totalCabinets,
    designedUnits,
    targetUnits,
    finish: input.project.finish,
    countertopTotals,
    totalCountertopSqFt: totalCountertopSqFt || round(planCountertopSqFt, 2),
    totalCountertopSlabs: totalCountertopSlabs || Math.round(planCountertopSlabs),
    totalCountertopLinearFeet,
    backsplashSqFt: round(backsplashSqFt, 2),
    sinkCount: Math.round(sinkCount),
    faucetCount: Math.round(faucetCount),
    flooringSqFt: round(flooringSqFt, 2),
    hardwareKnobs: Math.round(hardwareKnobs),
    hardwarePulls: Math.round(hardwarePulls),
    hardwareCupPulls: Math.round(hardwareCupPulls),
    hardwareTotals,
    bathroomFixtures,
    bathroomFixtureCount,
    container: {
      basis,
      cabinetsPerContainer,
      containers,
      minimumContainers,
      minimumCabinets,
      meetsMinimum: totalCabinets > 0 && minimumCabinets != null && totalCabinets >= minimumCabinets,
      isEstimate: true,
      note,
    },
    issues,
  };
}

// ─── Status rules ─────────────────────────────────────────────────────────────

export const MULTI_UNIT_STATUS_ORDER: Record<MultiUnitProjectStatus, number> = {
  designing: 0,
  quote_requested: 1,
  price_agreed: 2,
  sample_in_production: 3,
  sample_shipped: 4,
  sample_approved: 5,
  released_to_production: 6,
};

export function canEditFloorPlans(status: MultiUnitProjectStatus): boolean {
  return status === "designing";
}

/** Finishes and styles may be revised while designing and after a sample rejection. */
export function canEditProjectFinishes(status: MultiUnitProjectStatus): boolean {
  return status === "designing" || status === "price_agreed";
}

export function canEditBatches(status: MultiUnitProjectStatus): boolean {
  return canEditProjectFinishes(status);
}

export function canSubmitQuoteRequests(status: MultiUnitProjectStatus): boolean {
  return status === "designing";
}

export function canRequestQuoteSample(status: MultiUnitProjectStatus): boolean {
  return status === "price_agreed";
}

export function canApproveSample(status: MultiUnitProjectStatus, sampleStatus: MultiUnitSampleStatus): boolean {
  return status === "sample_shipped" && sampleStatus === "shipped";
}

export function canRejectSample(status: MultiUnitProjectStatus, sampleStatus: MultiUnitSampleStatus): boolean {
  return status === "sample_shipped" && sampleStatus === "shipped";
}

export function nextProjectStatusAfterSampleRejection(): MultiUnitProjectStatus {
  return "price_agreed";
}

/**
 * The release gate. A project cannot reach "released to production" without
 * the current sample approved. The database writes use this same predicate.
 */
export function canReleaseToProduction(
  status: MultiUnitProjectStatus,
  sampleStatus: MultiUnitSampleStatus,
): boolean {
  return status === "sample_approved" && sampleStatus === "approved";
}

export function nextProjectStatusAfterSampleApproval(): MultiUnitProjectStatus {
  return "sample_approved";
}

// ─── Build-list CSV ──────────────────────────────────────────────────────────

export interface MultiUnitFactoryBuildListOptions {
  projectName: string;
  location?: string | null;
  projectType?: string | null;
  factory?: {
    name: string;
    skuByCodeKey: Record<string, string>;
    finishByKey?: Record<string, string>;
    doorStyleByKey?: Record<string, string>;
  } | null;
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function multiUnitFinishMappingKey(
  finishType: MultiUnitFinishType,
  colorCode: string | null | undefined,
  doorStyleId: number | null | undefined,
): string {
  return `${finishType}|${normalizeMultiUnitCode(colorCode)}|${doorStyleId ?? ""}`;
}

/**
 * Spreadsheet-ready build list. One row per finish batch and master cabinet
 * code; the factory's own SKU and real finish name sit beside the platform
 * standard. No prices are included.
 */
export function buildMultiUnitBuildListCsv(
  rollup: MultiUnitRollup,
  options: MultiUnitFactoryBuildListOptions,
): string {
  const factory = options.factory ?? null;
  const rows: string[][] = [];
  const header = [
    "Finish Batch",
    "Master Cabinet Code",
    "Description",
    "Quantity",
    "Finish Type",
    "Color Standard",
    "Color Code",
    "Color Name",
    "Door Style",
    "Batch Units",
    ...(factory ? ["Factory SKU", "Factory Finish", "Factory Door Style"] : []),
  ];
  rows.push(header);
  for (const batch of rollup.batches) {
    if (batch.totalUnits <= 0 || batch.lines.length === 0) continue;
    const standard = finishStandardLabel(batch.finishType);
    const finishKey = multiUnitFinishMappingKey(batch.finishType, batch.finishCode, batch.doorStyleId);
    const factoryFinish = factory
      ? factory.finishByKey?.[finishKey]
        ?? factory.finishByKey?.[`${batch.finishType}|${normalizeMultiUnitCode(batch.finishCode)}|`]
        ?? ""
      : "";
    const factoryDoorStyle = factory && batch.doorStyleId != null
      ? factory.doorStyleByKey?.[String(batch.doorStyleId)] ?? ""
      : "";
    for (const line of batch.lines) {
      rows.push([
        batch.name,
        line.masterCode,
        line.description ?? "",
        String(line.quantity),
        batch.finishType,
        standard,
        batch.finishCode ?? "",
        batch.finishName ?? "",
        batch.doorStyleName ?? "",
        String(batch.totalUnits),
        ...(factory
          ? [
              factory.skuByCodeKey[line.codeKey] ?? "UNMAPPED",
              factoryFinish || "UNMAPPED",
              factoryDoorStyle || "UNMAPPED",
            ]
          : []),
      ]);
    }
  }
  if (rows.length === 1) {
    rows.push(["No cabinet quantities yet", "", "", "0", "", "", "", "", "", ""]);
  }
  const meta = [
    [`Project: ${options.projectName}`],
    [`Location: ${options.location?.trim() || "—"}`],
    [`Project type: ${options.projectType?.trim() || "—"}`],
    [`Factory: ${factory?.name ?? "Platform master list"}`],
    [`Total floor-plan units: ${rollup.designedUnits}`],
    [`Total cabinets: ${rollup.totalCabinets}`],
    [`Container estimate: ${rollup.container.containers == null ? "not available" : rollup.container.containers} (estimate only; factory or shipper confirms)`],
    [],
  ];
  return [...meta, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}
