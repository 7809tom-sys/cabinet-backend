/**
 * Sink + bottom grid package (Tom, Nov 30 2026).
 *
 * "You can make it a whole package as a add on item" â€” and the package price is
 * "the sum of all the items to make the package". So a package is never a new
 * price: it is the sink's tier price plus its grid's tier price, tier by tier.
 *
 * The grid is identified by the naming rule that already shipped: the grid's
 * name IS the sink model. That is the only link this module trusts, so a package
 * can never pair a sink with someone else's grid.
 *
 * Pure numbers, no database: the seed import, the admin list and the cart read
 * the same plan.
 */

export type PelicanPriceRow = {
  pelicanCode?: string | null;
  name?: string | null;
  category?: string | null;
  subCategory?: string | null;
  description?: string | null;
  listPrice?: number | string | null;
  priceTier2?: number | string | null;
  priceTier3?: number | string | null;
  priceTier4?: number | string | null;
};

export type SinkPackagePrices = {
  listPrice: number;
  priceTier2: number;
  priceTier3: number;
  priceTier4: number;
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
    prices: SinkPackagePrices;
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

/** Model a grid row is named after, per the shipped naming rule. */
export function gridSinkModel(name: string | null | undefined): string | null {
  const text = String(name ?? "").trim();
  const match = /^(PL-[A-Z0-9]+(?:\s+\(old\))?)\s+Bottom\s+Grid$/i.exec(text);
  return match ? match[1]! : text.toUpperCase().startsWith("PL-") ? text : null;
}

/**
 * Build the add-on package for one sink and the grid that carries its model.
 * The price is the sum of the members, tier by tier; a missing price on either
 * side refuses the package rather than selling a zero.
 */
export function buildSinkGridPackage(
  sink: PelicanPriceRow | null | undefined,
  grid: PelicanPriceRow | null | undefined,
): SinkPackage {
  const sinkCode = String(sink?.name ?? "").trim();
  const gridName = String(grid?.name ?? "").trim();
  if (!sink || !sinkCode) return { ok: false, reason: "No sink row for this package." };
  if (!grid || !gridName) return { ok: false, reason: `No bottom grid found for ${sinkCode}.` };
  const gridModel = gridSinkModel(gridName);
  if (gridModel !== sinkCode) {
    return {
      ok: false,
      reason: `The grid "${gridName}" is not the bottom grid for ${sinkCode}; the grid must carry the sink model as its name.`,
    };
  }

  const tiers: Array<keyof SinkPackagePrices> = ["listPrice", "priceTier2", "priceTier3", "priceTier4"];
  const summed = {} as SinkPackagePrices;
  for (const tier of tiers) {
    const sinkPrice = money(sink[tier]);
    const gridPrice = money(grid[tier]);
    if (sinkPrice == null || gridPrice == null) {
      return { ok: false, reason: `The ${tier} price is missing on ${sinkPrice == null ? sinkCode : gridName}, so the package cannot be priced as the sum of its items.` };
    }
    summed[tier] = Math.round((sinkPrice + gridPrice) * 100) / 100;
  }

  const gridCode = String(grid.pelicanCode ?? gridName);
  return {
    ok: true,
    code: sinkCode,
    name: `${sinkCode} sink + bottom grid`,
    sinkCode,
    gridCode,
    members: [sinkCode, gridCode],
    prices: summed,
    notes: [
      `Package ${sinkCode}: the sink plus its matching bottom grid (${gridCode}), priced as the sum of the two items in every tier.`,
      `Tier prices: $${summed.listPrice.toFixed(2)} / $${summed.priceTier2.toFixed(2)} / $${summed.priceTier3.toFixed(2)} / $${summed.priceTier4.toFixed(2)}.`,
    ],
  };
}

/**
 * SELL price for a package (Tom, Nov 30 2026).
 *
 * The catalog figures — here and in the vendor PDF — are OUR COST, not a shelf
 * price. The Designer sells a Pelican product at cost × (1 + the markup for its
 * own category), from `pelican_category_markups`. A package therefore sells at
 * the SUM OF ITS MEMBERS' SELL PRICES, each with its own category markup — never
 * one blended markup on the summed cost, which would move margin the moment the
 * sink and the accessory are marked up differently.
 */
export function sellPriceForCost(cost: number, markupBps: number): number {
  const bps = Number.isFinite(markupBps) ? markupBps : 0;
  return Math.round(cost * (1 + bps / 10000) * 100) / 100;
}

/** Sell tiers for a package: Σ member sell price, tier by tier. */
export function packageSellPrices(input: {
  sinkCosts: SinkPackagePrices;
  gridCosts: SinkPackagePrices;
  sinkMarkupBps: number;
  gridMarkupBps: number;
}): SinkPackagePrices {
  const tier = (key: keyof SinkPackagePrices) => Math.round((
    sellPriceForCost(input.sinkCosts[key], input.sinkMarkupBps)
    + sellPriceForCost(input.gridCosts[key], input.gridMarkupBps)
  ) * 100) / 100;
  return {
    listPrice: tier("listPrice"),
    priceTier2: tier("priceTier2"),
    priceTier3: tier("priceTier3"),
    priceTier4: tier("priceTier4"),
  };
}

/**
 * Pair every sink with its grid from one catalog list. Sinks without a grid, or
 * with a grid that does not carry their model, come back in `unpaired` with the
 * reason, so an import reports the gap instead of silently dropping it.
 */
export function planSinkGridPackages(products: readonly PelicanPriceRow[]): {
  packages: Array<Extract<SinkPackage, { ok: true }>>;
  unpaired: Array<{ sinkCode: string; reason: string }>;
} {
  const sinks = products.filter((row) =>
    !/bottom\s+grid/i.test(String(row.name ?? ""))
    && /sink|farmhouse|apron/i.test(`${row.category ?? ""} ${row.subCategory ?? ""} ${row.description ?? ""} ${row.name ?? ""} ${row.pelicanCode ?? ""}`));
  const grids = products.filter((row) => /bottom\s+grid/i.test(`${row.name ?? ""} ${row.pelicanCode ?? ""}`));
  const packages: Array<Extract<SinkPackage, { ok: true }>> = [];
  const unpaired: Array<{ sinkCode: string; reason: string }> = [];
  for (const sink of sinks) {
    const sinkCode = String(sink.name ?? "").trim();
    const grid = grids.find((candidate) => gridSinkModel(candidate.name) === sinkCode);
    const built = buildSinkGridPackage(sink, grid);
    if (built.ok) packages.push(built);
    else unpaired.push({ sinkCode, reason: built.reason });
  }
  return { packages, unpaired };
}

