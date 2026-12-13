import {
  HARDWARE_VALUE_PACK_TEMPLATES,
  hardwareValuePackUnitPriceCents,
  isHardwareKnobProductType,
  isHardwarePullProductType,
  type HardwareValuePackTemplateId,
} from "@shared/hardwareValuePacks";

export type HardwareValuePackRow = {
  id: number;
  sku: string;
  name: string;
  collection: string | null;
  productType: string | null;
  finish: string | null;
  configurationLabel: string | null;
  imageUrl: string | null;
  unitPriceCents: number | null;
};

export type HardwareValuePackItem = {
  role: "knob" | "pull";
  vendorProductId: number;
  sku: string;
  collection: string;
  productType: string;
  label: string;
  finish: string;
  imageUrl: string | null;
  qty: number;
  regularUnitCents: number;
  packUnitCents: number;
};

export type HardwareValuePack = {
  templateId: HardwareValuePackTemplateId;
  name: string;
  blurb: string;
  discountBps: number;
  knobQty: number;
  pullQty: number;
  regularTotalCents: number;
  packTotalCents: number;
  savingsCents: number;
  items: HardwareValuePackItem[];
};

export type HardwareValuePackCollection = {
  name: string;
  finishes: string[];
};

export type HardwareValuePackCatalog = {
  collections: HardwareValuePackCollection[];
  selected: { collection: string; finish: string } | null;
  packs: HardwareValuePack[];
};

type Candidate = {
  row: HardwareValuePackRow;
  unitPriceCents: number;
};

type Option = {
  collection: string;
  finish: string;
  knob: Candidate;
  pull: Candidate;
};

function text(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

/** Prefer the common 96 mm / 3-inch pull, then 128 mm, then anything. */
function pullPreference(label: string): number {
  if (/\b96\s*mm\b|\b3\s*(?:in|inch|")|\b3-3\/4/i.test(label)) return 0;
  if (/\b128\s*mm\b|\b5\s*(?:in|inch|")/i.test(label)) return 1;
  return 2;
}

function cheaperFirst(a: Candidate, b: Candidate): number {
  return a.unitPriceCents - b.unitPriceCents || a.row.sku.localeCompare(b.row.sku);
}

function pullFirst(a: Candidate, b: Candidate): number {
  return pullPreference(text(a.row.configurationLabel) || a.row.name)
    - pullPreference(text(b.row.configurationLabel) || b.row.name)
    || cheaperFirst(a, b);
}

function eligibleRows(rows: readonly HardwareValuePackRow[]): HardwareValuePackRow[] {
  return rows
    .filter((row) => text(row.collection) && text(row.finish) && (row.unitPriceCents ?? 0) > 0)
    .map((row) => ({ ...row, unitPriceCents: Math.round(row.unitPriceCents!) }));
}

/**
 * Build one ready-made Value Pack option per collection+finish. The knob and
 * pull are the lowest-priced eligible configurations in that exact finish, so
 * the storefront can offer a real bundle for every style without hand-curating
 * hundreds of SKUs. The pull choice prefers a standard 96 mm center-to-center
 * size when the collection has one.
 */
export function buildHardwareValuePackOptions(rows: readonly HardwareValuePackRow[]): Option[] {
  const groups = new Map<string, { collection: string; finish: string; knobs: Candidate[]; pulls: Candidate[] }>();
  for (const row of eligibleRows(rows)) {
    const collection = text(row.collection);
    const finish = text(row.finish);
    const key = `${collection}\u0000${finish}`.toLowerCase();
    const group = groups.get(key) ?? { collection, finish, knobs: [], pulls: [] };
    const candidate = { row, unitPriceCents: row.unitPriceCents! };
    if (isHardwareKnobProductType(row.productType)) group.knobs.push(candidate);
    else if (isHardwarePullProductType(row.productType)) group.pulls.push(candidate);
    groups.set(key, group);
  }
  const options: Option[] = [];
  groups.forEach((group) => {
    group.knobs.sort(cheaperFirst);
    group.pulls.sort(pullFirst);
    const knob = group.knobs[0];
    const pull = group.pulls[0];
    if (!knob || !pull) return;
    options.push({ collection: group.collection, finish: group.finish, knob, pull });
  });
  return options.sort((a, b) => a.collection.localeCompare(b.collection) || a.finish.localeCompare(b.finish));
}

function buildPack(option: Option, templateId: HardwareValuePackTemplateId): HardwareValuePack | null {
  const template = HARDWARE_VALUE_PACK_TEMPLATES.find((candidate) => candidate.id === templateId);
  if (!template) return null;
  const knobUnit = hardwareValuePackUnitPriceCents(option.knob.unitPriceCents, template.discountBps);
  const pullUnit = hardwareValuePackUnitPriceCents(option.pull.unitPriceCents, template.discountBps);
  if (knobUnit == null || pullUnit == null) return null;
  const knobRow = option.knob.row;
  const pullRow = option.pull.row;
  const items: HardwareValuePackItem[] = [
    {
      role: "knob",
      vendorProductId: knobRow.id,
      sku: knobRow.sku,
      collection: option.collection,
      productType: text(knobRow.productType),
      label: text(knobRow.configurationLabel) || knobRow.name,
      finish: option.finish,
      imageUrl: knobRow.imageUrl,
      qty: template.knobQty,
      regularUnitCents: option.knob.unitPriceCents,
      packUnitCents: knobUnit,
    },
    {
      role: "pull",
      vendorProductId: pullRow.id,
      sku: pullRow.sku,
      collection: option.collection,
      productType: text(pullRow.productType),
      label: text(pullRow.configurationLabel) || pullRow.name,
      finish: option.finish,
      imageUrl: pullRow.imageUrl,
      qty: template.pullQty,
      regularUnitCents: option.pull.unitPriceCents,
      packUnitCents: pullUnit,
    },
  ];
  const regularTotalCents = items.reduce((sum, item) => sum + item.regularUnitCents * item.qty, 0);
  const packTotalCents = items.reduce((sum, item) => sum + item.packUnitCents * item.qty, 0);
  return {
    templateId: template.id,
    name: template.name,
    blurb: template.blurb,
    discountBps: template.discountBps,
    knobQty: template.knobQty,
    pullQty: template.pullQty,
    regularTotalCents,
    packTotalCents,
    savingsCents: Math.max(0, regularTotalCents - packTotalCents),
    items,
  };
}

function optionPacks(option: Option): HardwareValuePack[] {
  return HARDWARE_VALUE_PACK_TEMPLATES
    .map((template) => buildPack(option, template.id))
    .filter((pack): pack is HardwareValuePack => pack != null);
}

/** Pick the lowest-priced selection, used when the shopper has not chosen yet. */
function defaultOption(options: readonly Option[]): Option | null {
  let best: Option | null = null;
  let bestTotal = Number.POSITIVE_INFINITY;
  for (const option of options) {
    const starter = buildPack(option, "starter");
    if (!starter) continue;
    if (starter.packTotalCents < bestTotal) {
      best = option;
      bestTotal = starter.packTotalCents;
    }
  }
  return best;
}

export function hardwareValuePackCatalog(
  rows: readonly HardwareValuePackRow[],
  requested?: { collection?: string | null; finish?: string | null },
): HardwareValuePackCatalog {
  const options = buildHardwareValuePackOptions(rows);
  if (options.length === 0) return { collections: [], selected: null, packs: [] };

  const collectionNames = Array.from(new Set(options.map((option) => option.collection)))
    .sort((a, b) => a.localeCompare(b));
  const collections = collectionNames.map((name) => ({
    name,
    finishes: Array.from(new Set(
      options.filter((option) => option.collection === name).map((option) => option.finish),
    )).sort((a, b) => a.localeCompare(b)),
  }));

  const requestedCollection = text(requested?.collection).toLowerCase();
  const requestedFinish = text(requested?.finish).toLowerCase();
  const collectionOptions = requestedCollection
    ? options.filter((option) => option.collection.toLowerCase() === requestedCollection)
    : [];
  const selected = (requestedFinish
    ? collectionOptions.find((option) => option.finish.toLowerCase() === requestedFinish) ?? collectionOptions[0]
    : collectionOptions[0]) ?? defaultOption(options);
  if (!selected) return { collections, selected: null, packs: [] };

  return {
    collections,
    selected: { collection: selected.collection, finish: selected.finish },
    packs: optionPacks(selected),
  };
}
