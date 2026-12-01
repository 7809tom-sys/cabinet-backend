/**
 * Sink + bottom grid package (Tom, Nov 30 2026).
 *
 * "You can make it a whole package as a add on item" - and the package price is
 * "the sum of all the items to make the package". So a package is never a new
 * price: it is the sink's sell price plus its grid's sell price, tier by tier.
 *
 * The grid is identified by the grid's own model name. The shipped naming rule
 * makes the grid name the sink model (`PL-FC3018SB`), and shared grids name
 * every model they serve (`PL-HA108/PL-HA108 ADA`). `sinkMatchesGrid` is the
 * only link this module trusts, so a package can never pair a sink with
 * someone else's grid.
 *
 * COST vs SELL. The vendor catalog/PDF figures (pelican_products.listPrice and
 * priceTier2..4) are OUR COST, not a shelf price. Everything this module sums
 * from those columns is named `cost*`; a sell price only exists after a category
 * markup from `pelican_category_markups` is applied. Keeping the two types
 * separate is what stops a cost being read as a sell price.
 *
 * Tiers are nullable because the real catalog carries fewer than four cost
 * tiers: every seed row has listPrice and priceTier2..4 are empty. A missing
 * tier stays null (no price at that tier); it is never treated as a free item.
 *
 * Pure numbers, no database: the seed import, the admin list and the cart read
 * the same plan.
 */

/**
 * Pelican catalog row fields this module reads. `listPrice` / `priceTier2..4`
 * are the database column names, but they hold COST - see `costFromRow`.
 */
export type PelicanPriceRow = {
  pelicanCode?: string | null;
  name?: string | null;
  category?: string | null;
  subCategory?: string | null;
  description?: string | null;
  /** Vendor list COST. Name follows the database column, not the meaning. */
  listPrice?: number | string | null;
  /** Vendor tier-2 COST. */
  priceTier2?: number | string | null;
  /** Vendor tier-3 COST. */
  priceTier3?: number | string | null;
  /** Vendor tier-4 COST. */
  priceTier4?: number | string | null;
};

/** The four cost tiers, named after what they are. Null = no cost at that tier. */
export type PelicanCostTiers = {
  listCost: number | null;
  costTier2: number | null;
  costTier3: number | null;
  costTier4: number | null;
};

/** The four sell tiers, already marked up. Never interchangeable with cost. */
export type PelicanSellTiers = {
  listPrice: number | null;
  priceTier2: number | null;
  priceTier3: number | null;
  priceTier4: number | null;
};

export const PELICAN_COST_TIERS = ["listCost", "costTier2", "costTier3", "costTier4"] as const;
export type PelicanCostTier = (typeof PELICAN_COST_TIERS)[number];

/**
 * Database column backing each cost tier. The vendor feed calls the cost
 * columns `listPrice` / `priceTier2..4`; this map is the one place that
 * translation lives.
 */
export const PELICAN_COST_COLUMN: Record<PelicanCostTier, keyof PelicanPriceRow> = {
  listCost: "listPrice",
  costTier2: "priceTier2",
  costTier3: "priceTier3",
  costTier4: "priceTier4",
};

/** Sell tier backing each cost tier, for callers that switch on one tier. */
export const PELICAN_SELL_TIER: Record<PelicanCostTier, keyof PelicanSellTiers> = {
  listCost: "listPrice",
  costTier2: "priceTier2",
  costTier3: "priceTier3",
  costTier4: "priceTier4",
};

export type SinkPackage =
  | {
    ok: true;
    /** The sink model: also the package's own code and name. */
    code: string;
    name: string;
    sinkCode: string;
    gridCode: string;
    members: [string, string];
    /** Summed member COST, tier by tier. Never a sell price. */
    costs: PelicanCostTiers;
    notes: string[];
  }
  | { ok: false; reason: string };

function money(value: number | string | null | undefined): number | null {
  // Number(null) is 0 and Number("") is 0: a missing price must read as missing,
  // never as a free item.
  if (value == null || (typeof value === "string" && value.trim() === "")) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** One cost tier from a catalog row, or null when it is missing. */
export function costFromRow(row: PelicanPriceRow | null | undefined, tier: PelicanCostTier): number | null {
  if (!row) return null;
  return money(row[PELICAN_COST_COLUMN[tier]]);
}

// ---------------------------------------------------------------- pairing ----

/** Finishes that can trail a sink model in the source name. */
const FINISH_SUFFIXES = [
  "stainless steel",
  "brushed nickel",
  "matte black",
  "gunmetal black",
  "black",
  "white",
  "grey",
  "gray",
  "biscuit",
  "bone",
  "chrome",
  "chromium",
  "bronze",
  // Fireclay colour lines. Kept explicit even though the generic trailing-word
  // rule below also covers them, so a future colour cannot silently pair wrong.
  "alpina",
  "chroma",
  "concrete",
  "onyx",
  "gunmetal",
  "mocha",
  "sand",
  "green",
  "pink",
  "red",
  "blue",
  "teal",
  "yellow",
];

/**
 * Trailing tokens that are part of the model or of the shipping description and
 * must never be stripped to invent a base model.
 */
const NON_COLOUR_SUFFIX = /^(ADA|OLD|DEEP|COVER|HOLE|PARTS|STRAINER|CLIPS?|PACK|PACKED|OVERFLOW|BN|CHR|MB|BG|ORB|R\d+|\d{1,2}G|\d+(\.\d+)?"?)$/i;

/** Source variant tokens that decorate a sink SKU without changing its model. */
const SINK_VARIANT_SUFFIXES: RegExp[] = [
  /\s+R\d+$/i, // radius: R0, R10, R15, R20
  /\s+\d{1,2}g$/i, // gauge: 16g, 18g
  /\s+\d{1,2}"?\s*Deep$/i, // PL-VS3018 8" Deep
];

function normalizedModel(text: string): string {
  return text.trim().replace(/\s+/g, " ").toUpperCase();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Every model name a catalog row could stand for. A sink named
 * `PL-HA108 R0 16g` answers to `PL-HA108`; a fireclay finish variant
 * `PL-FC3018SB Black` answers to `PL-FC3018SB`; `(old)` rows keep the marker
 * because the retired grid carries it too.
 */
export function sinkModelCandidates(row: PelicanPriceRow | null | undefined): string[] {
  const found = new Set<string>();
  for (const rawValue of [row?.name, row?.pelicanCode]) {
    const raw = String(rawValue ?? "").trim();
    if (!raw) continue;
    // A grid code is "<model> Bottom Grid"; a sink code never is.
    const base = raw.replace(/\s+Bottom\s+Grid\s*$/i, "").trim();
    if (!base) continue;
    found.add(normalizedModel(base));
    if (/\(old\)$/i.test(base)) {
      // The retired model is its own model; do not strip "(old)".
      continue;
    }
    let variantStripped = base;
    for (let pass = 0; pass < 4; pass += 1) {
      let next = variantStripped;
      for (const suffix of SINK_VARIANT_SUFFIXES) next = next.replace(suffix, "").trim();
      if (next === variantStripped) break;
      variantStripped = next;
    }
    found.add(normalizedModel(variantStripped));
    for (const finish of FINISH_SUFFIXES) {
      const re = new RegExp(`\\s+${escapeRegExp(finish)}$`, "i");
      if (re.test(variantStripped)) {
        found.add(normalizedModel(variantStripped.replace(re, "")));
      }
    }
    // One generic trailing colour/series word, so a new fireclay finish pairs
    // without a code change. Never strip ADA, "(old)", a gauge, a radius, or a
    // descriptive word such as "Deep" / "Cover".
    const tokens = variantStripped.split(" ").filter(Boolean);
    const last = tokens[tokens.length - 1] ?? "";
    if (tokens.length > 1 && !NON_COLOUR_SUFFIX.test(last) && /^[A-Z0-9][A-Z0-9'"-]*$/i.test(last)) {
      found.add(normalizedModel(tokens.slice(0, -1).join(" ")));
    }
  }
  return Array.from(found).filter(Boolean);
}

/**
 * Every model a bottom grid serves. Single-model grids carry one name; shared
 * grids name every model they fit with slashes (`PL-VS6040/PL-VS4060/PL-VT6040`).
 * The grid's pelicanCode is the fallback, with its " Bottom Grid" suffix removed.
 */
export function gridModelCandidates(row: PelicanPriceRow | null | undefined): string[] {
  const name = String(row?.name ?? "").trim();
  const code = String(row?.pelicanCode ?? "").trim();
  const source = name || code;
  const stripped = source.replace(/\s+Bottom\s+Grid\s*$/i, "").trim();
  return Array.from(new Set(
    stripped
      .split("/")
      .map((part) => normalizedModel(part))
      .filter(Boolean),
  ));
}

/**
 * A sink catalog row: never a bottom grid and never an accessory.
 *
 * Sub-category wins because the Pelican "Sinks & Faucets" line mixes real sinks
 * with strainers, drains, grids and disposals; a text match on "sink" alone
 * would package a strainer. Rows with no sub-category fall back to their text.
 */
const ACCESSORY_WORDS = /\b(accessor|disposal|strainer|drain|colander|cutting board|rinse basket|clips?|flange|mounting|template)\b/i;

export function isSinkCatalogRow(row: PelicanPriceRow | null | undefined): boolean {
  if (!row) return false;
  if (/bottom\s+grid/i.test(`${row.name ?? ""} ${row.pelicanCode ?? ""}`)) return false;
  const sub = String(row.subCategory ?? "").trim().toLowerCase();
  if (sub.includes("accessor") || sub.includes("disposal")) return false;
  if (ACCESSORY_WORDS.test(`${sub} ${row.name ?? ""}`)) return false;
  // One source row is mis-categorised as a sink: "GoClips Standard Sink Clips".
  if (/goclip/i.test(`${sub} ${row.name ?? ""}`)) return false;
  if (sub === "sinks") return true;
  if (sub) return false;
  return /sink|farmhouse|apron/i.test(`${row.category ?? ""} ${row.description ?? ""} ${row.name ?? ""}`);
}

/**
 * True when any sink model name answers to any model the grid serves.
 */
export function sinkMatchesGrid(
  sink: PelicanPriceRow | null | undefined,
  grid: PelicanPriceRow | null | undefined,
): boolean {
  const sinkModels = sinkModelCandidates(sink);
  if (sinkModels.length === 0) return false;
  const gridModels = new Set(gridModelCandidates(grid));
  return sinkModels.some((model) => gridModels.has(model));
}

/**
 * Model a grid row is named after, per the shipped single-model naming rule.
 * Kept for single-model callers; `gridModelCandidates` handles shared grids.
 */
export function gridSinkModel(name: string | null | undefined): string | null {
  const text = String(name ?? "").trim();
  const match = /^(PL-[A-Z0-9]+(?:\s+\(old\))?)\s+Bottom\s+Grid$/i.exec(text);
  return match ? match[1]! : text.toUpperCase().startsWith("PL-") ? text : null;
}

// ---------------------------------------------------------------- package ----

/**
 * Build the add-on package for one sink and the grid that carries its model.
 * The cost is the sum of the members, tier by tier; a tier missing on either
 * side stays null, and a package with no list-tier cost is refused rather than
 * sold at zero.
 */
export function buildSinkGridPackage(
  sink: PelicanPriceRow | null | undefined,
  grid: PelicanPriceRow | null | undefined,
): SinkPackage {
  const sinkCode = String(sink?.name ?? "").trim();
  const gridName = String(grid?.name ?? "").trim();
  if (!sink || !sinkCode) return { ok: false, reason: "No sink row for this package." };
  if (!grid || !gridName) return { ok: false, reason: `No bottom grid found for ${sinkCode}.` };
  if (!sinkMatchesGrid(sink, grid)) {
    return {
      ok: false,
      reason: `The grid "${gridName}" is not the bottom grid for ${sinkCode}; the grid must carry the sink model in its name.`,
    };
  }

  const summed = {} as PelicanCostTiers;
  for (const tier of PELICAN_COST_TIERS) {
    const sinkCost = costFromRow(sink, tier);
    const gridCost = costFromRow(grid, tier);
    // Both members must carry a cost at a tier for that tier to exist. A
    // missing tier is null, never 0 and never silently the list cost.
    summed[tier] = sinkCost == null || gridCost == null
      ? null
      : Math.round((sinkCost + gridCost) * 100) / 100;
  }
  if (summed.listCost == null) {
    return { ok: false, reason: `The listCost cost is missing on ${costFromRow(sink, "listCost") == null ? sinkCode : gridName}, so the package cannot be priced as the sum of its items.` };
  }

  const gridCode = String(grid.pelicanCode ?? gridName);
  return {
    ok: true,
    code: sinkCode,
    name: `${sinkCode} sink + bottom grid`,
    sinkCode,
    gridCode,
    members: [sinkCode, gridCode],
    costs: summed,
    notes: [
      `Package ${sinkCode}: the sink plus its matching bottom grid (${gridCode}), costed as the sum of the two items in every priced tier.`,
      `Cost tiers: $${summed.listCost.toFixed(2)} / ${summed.costTier2 == null ? "n/a" : `$${summed.costTier2.toFixed(2)}`} / ${summed.costTier3 == null ? "n/a" : `$${summed.costTier3.toFixed(2)}`} / ${summed.costTier4 == null ? "n/a" : `$${summed.costTier4.toFixed(2)}`}. Sell prices are these cost tiers plus each member's own category markup.`,
    ],
  };
}

/**
 * SELL price for a package (Tom, Nov 30 2026).
 *
 * The catalog figures - here and in the vendor PDF - are OUR COST, not a shelf
 * price. The Designer sells a Pelican product at cost x (1 + the markup for its
 * own category), from `pelican_category_markups`. A package therefore sells at
 * the SUM OF ITS MEMBERS' SELL PRICES, each with its own category markup - never
 * one blended markup on the summed cost, which would move margin the moment the
 * sink and the accessory are marked up differently.
 */
export function sellPriceForCost(cost: number, markupBps: number): number {
  const bps = Number.isFinite(markupBps) ? markupBps : 0;
  return Math.round(cost * (1 + bps / 10000) * 100) / 100;
}

/** Sell tiers for a package: sum of member sell price, tier by tier. */
export function packageSellPrices(input: {
  sinkCosts: PelicanCostTiers;
  gridCosts: PelicanCostTiers;
  sinkMarkupBps: number;
  gridMarkupBps: number;
}): PelicanSellTiers {
  const out = {} as PelicanSellTiers;
  for (const key of PELICAN_COST_TIERS) {
    const sellKey = PELICAN_SELL_TIER[key];
    const sinkCost = input.sinkCosts[key];
    const gridCost = input.gridCosts[key];
    out[sellKey] = sinkCost == null || gridCost == null
      ? null
      : Math.round((
        sellPriceForCost(sinkCost, input.sinkMarkupBps)
        + sellPriceForCost(gridCost, input.gridMarkupBps)
      ) * 100) / 100;
  }
  return out;
}

/**
 * Pair every sink with its grid from one catalog list. Sinks without a grid, or
 * with a grid that does not carry their model, come back in `unpaired` with the
 * reason, so an import reports the gap instead of silently dropping it.
 *
 * When several sinks share one grid (a shared grid, or finish variants of one
 * model) every sink gets its own package row: the members are one sink + the
 * grid, and the sell price is the sum of those two members.
 */
export function planSinkGridPackages(products: readonly PelicanPriceRow[]): {
  packages: Array<Extract<SinkPackage, { ok: true }>>;
  unpaired: Array<{ sinkCode: string; reason: string }>;
} {
  const sinks = products.filter((row) => isSinkCatalogRow(row));
  const grids = products.filter((row) => /bottom\s+grid/i.test(`${row.name ?? ""} ${row.pelicanCode ?? ""}`));
  const packages: Array<Extract<SinkPackage, { ok: true }>> = [];
  const unpaired: Array<{ sinkCode: string; reason: string }> = [];
  const used = new Set<string>();
  for (const sink of sinks) {
    const sinkCode = String(sink.name ?? "").trim();
    if (!sinkCode || used.has(sinkCode)) continue;
    used.add(sinkCode);
    // Exact single-model grid first, then a shared (slash) grid.
    const grid = grids.find((candidate) => gridModelCandidates(candidate).length === 1 && sinkMatchesGrid(sink, candidate))
      ?? grids.find((candidate) => sinkMatchesGrid(sink, candidate));
    const built = buildSinkGridPackage(sink, grid);
    if (built.ok) packages.push(built);
    else unpaired.push({ sinkCode, reason: built.reason });
  }
  return { packages, unpaired };
}
