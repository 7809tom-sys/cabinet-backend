/**
 * Reader + discovery for the Pelican sink + bottom-grid add-on package.
 *
 * Storage is one `pelican_sink_packages` row per sink SKU: the sink member and
 * the grid member. Price is never stored. Every read sums the two members' own
 * sell prices (each marked up by its own category) exactly as
 * `shared/pelicanSinkPackage.ts` specifies, so the package can never drift from
 * its parts.
 *
 * A package is only offerable when both members have a positive sell price AND
 * the grid has an enabled shipping profile with usable carton facts. Freight
 * refuses the whole cart when a surface line has no profile, so an offer that
 * cannot ship would block checkout; `readyToSell` is that guard.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { getDb } from "../db";
import { pelicanProducts, pelicanShippingProfiles, pelicanSinkPackages } from "../../drizzle/pelicanSchema";
import { gridModelCandidates, isSinkCatalogRow, sinkMatchesGrid, type PelicanPriceRow } from "../../shared/pelicanSinkPackage";
import { positiveAuthorizedSurfaceBase } from "../../shared/surfacePricing";
import { loadMarkupMap, sellPriceOf, type MarkupMap } from "./pelicanSurfacePricing";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export { isSinkCatalogRow };

export type PackageMember = {
  id: number;
  code: string;
  slug: string;
  name: string;
  category: string;
  subCategory: string | null;
  size: string | null;
  imageUrl: string | null;
  materialImageUrl: string | null;
  /** Authorized cost basis (landed cost when positive, else supplier list). */
  cost: number | null;
  /** The member's own sell price: cost x its own category markup. */
  sellPrice: number | null;
  /** An enabled freight profile with usable carton facts. */
  shippingReady: boolean;
};

export type SinkGridPackageView = {
  id: number;
  /** Package code = the exact sink catalog name. */
  packageCode: string;
  name: string;
  isActive: boolean;
  sink: PackageMember;
  grid: PackageMember;
  /** Summed member cost, the same basis each sell price is derived from. */
  packageCost: number | null;
  /** The package price: the sum of the members' own sell prices. */
  packageSellPrice: number | null;
  /** Safe to offer in the Designer/cart as a shippable, priced package. */
  readyToSell: boolean;
  /** Why an inactive/unpriced/unshippable package cannot be offered. */
  blockedReason: string | null;
};

export type DiscoveredPackagePair = {
  sinkCode: string;
  gridCode: string;
};

const GRID_ROW = /bottom\s+grid/i;

function isGridRow(row: PelicanPriceRow): boolean {
  return GRID_ROW.test(`${row.name ?? ""} ${row.pelicanCode ?? ""}`);
}

/**
 * Pair every sink with the grid that names its model. A single-model grid is
 * preferred over a shared slash grid, so `PL-VS3018 16g` takes `PL-VS3018`
 * before `PL-VS3018/PL-VS3018 ADA`.
 */
export function discoverSinkGridPairs(products: readonly PelicanPriceRow[]): {
  pairs: DiscoveredPackagePair[];
  unpaired: Array<{ sinkCode: string; reason: string }>;
} {
  const grids = products.filter(isGridRow);
  const pairs: DiscoveredPackagePair[] = [];
  const unpaired: Array<{ sinkCode: string; reason: string }> = [];
  const seen = new Set<string>();
  for (const sink of products) {
    if (!isSinkCatalogRow(sink)) continue;
    const sinkCode = String(sink.name ?? "").trim();
    if (!sinkCode || seen.has(sinkCode)) continue;
    seen.add(sinkCode);
    const grid = grids.find((candidate) => gridModelCandidates(candidate).length === 1 && sinkMatchesGrid(sink, candidate))
      ?? grids.find((candidate) => sinkMatchesGrid(sink, candidate));
    if (!grid) {
      unpaired.push({ sinkCode, reason: `No bottom grid names ${sinkCode}.` });
      continue;
    }
    const gridCode = String(grid.pelicanCode ?? "").trim();
    if (!gridCode) {
      unpaired.push({ sinkCode, reason: "The matched grid row has no pelicanCode." });
      continue;
    }
    pairs.push({ sinkCode, gridCode });
  }
  return { pairs, unpaired };
}

function profileIsReady(row: {
  isEnabled: boolean;
  originZip: string;
  packageLengthIn: unknown;
  packageWidthIn: unknown;
  packageHeightIn: unknown;
  packageWeightLbs: unknown;
} | undefined): boolean {
  if (!row || !row.isEnabled) return false;
  if ((row.originZip ?? "").trim() === "") return false;
  for (const dim of [row.packageLengthIn, row.packageWidthIn, row.packageHeightIn, row.packageWeightLbs]) {
    const value = Number(dim);
    if (!Number.isFinite(value) || value <= 0) return false;
  }
  return true;
}

function memberFromRow(
  row: typeof pelicanProducts.$inferSelect,
  markup: MarkupMap,
  shippingReady: boolean,
): PackageMember {
  return {
    id: row.id,
    code: row.pelicanCode,
    slug: row.slug,
    name: row.name,
    category: row.category,
    subCategory: row.subCategory ?? null,
    size: row.size ?? null,
    imageUrl: row.imageUrl ?? null,
    materialImageUrl: row.materialImageUrl ?? null,
    cost: positiveAuthorizedSurfaceBase(row),
    sellPrice: sellPriceOf(row, markup),
    shippingReady,
  };
}

/**
 * Price one package row from its two member rows. Pure so the "package = sum of
 * the members' own sell prices" contract is testable without a database.
 */
export function buildSinkGridPackageView(input: {
  packageRow: typeof pelicanSinkPackages.$inferSelect;
  sinkRow: typeof pelicanProducts.$inferSelect;
  gridRow: typeof pelicanProducts.$inferSelect;
  sinkShippingReady: boolean;
  gridShippingReady: boolean;
  markup: MarkupMap;
}): SinkGridPackageView {
  const { packageRow, markup } = input;
  const sink = memberFromRow(input.sinkRow, markup, input.sinkShippingReady);
  const grid = memberFromRow(input.gridRow, markup, input.gridShippingReady);
  const priced = sink.sellPrice != null && grid.sellPrice != null;
  const packageSellPrice = priced ? Math.round((sink.sellPrice! + grid.sellPrice!) * 100) / 100 : null;
  const packageCost = sink.cost != null && grid.cost != null
    ? Math.round((sink.cost + grid.cost) * 100) / 100
    : null;
  const blockedReason = !packageRow.isActive
    ? "The package is turned off."
    : packageSellPrice == null
      ? "A member has no authorized cost, so the package has no sell price."
      : !sink.shippingReady
        ? "The sink has no enabled shipping profile with carton facts."
        : !grid.shippingReady
          ? "The grid has no enabled shipping profile with carton facts; adding it would block checkout freight."
          : null;
  return {
    id: packageRow.id,
    packageCode: packageRow.sinkCode,
    name: `${packageRow.sinkCode} sink + bottom grid`,
    isActive: packageRow.isActive,
    sink,
    grid,
    packageCost,
    packageSellPrice,
    readyToSell: blockedReason == null,
    blockedReason,
  };
}

/** Price + readiness for already-loaded package rows. */
export async function loadPackageViews(
  db: Db,
  packages: readonly (typeof pelicanSinkPackages.$inferSelect)[],
): Promise<SinkGridPackageView[]> {
  if (packages.length === 0) return [];
  const ids = Array.from(new Set(packages.flatMap((pkg) => [pkg.sinkProductId, pkg.gridProductId]))).filter((id) => id > 0);
  if (ids.length === 0) return [];
  const [products, profiles, markup] = await Promise.all([
    db.select().from(pelicanProducts).where(inArray(pelicanProducts.id, ids)),
    db
      .select({
        productId: pelicanShippingProfiles.pelicanProductId,
        isEnabled: pelicanShippingProfiles.isEnabled,
        originZip: pelicanShippingProfiles.originZip,
        packageLengthIn: pelicanShippingProfiles.packageLengthIn,
        packageWidthIn: pelicanShippingProfiles.packageWidthIn,
        packageHeightIn: pelicanShippingProfiles.packageHeightIn,
        packageWeightLbs: pelicanShippingProfiles.packageWeightLbs,
      })
      .from(pelicanShippingProfiles)
      .where(and(inArray(pelicanShippingProfiles.pelicanProductId, ids), eq(pelicanShippingProfiles.isEnabled, true))),
    loadMarkupMap(db),
  ]);
  const productById = new Map(products.map((row) => [row.id, row]));
  const readyByProductId = new Map<number, boolean>();
  for (const profile of profiles) {
    readyByProductId.set(profile.productId, profileIsReady(profile));
  }

  const views: SinkGridPackageView[] = [];
  for (const pkg of packages) {
    const sinkRow = productById.get(pkg.sinkProductId);
    const gridRow = productById.get(pkg.gridProductId);
    // A broken row (member deleted) is skipped: the admin SQL check reports it.
    if (!sinkRow || !gridRow) continue;
    views.push(buildSinkGridPackageView({
      packageRow: pkg,
      sinkRow,
      gridRow,
      sinkShippingReady: readyByProductId.get(sinkRow.id) === true,
      gridShippingReady: readyByProductId.get(gridRow.id) === true,
      markup,
    }));
  }
  return views.sort((a, b) => a.packageCode.localeCompare(b.packageCode, undefined, { numeric: true }));
}

/** All stored packages (admin list), with derived prices and blockers. */
export async function listSinkPackages(db: Db, options: { activeOnly?: boolean } = {}): Promise<SinkGridPackageView[]> {
  const query = db.select().from(pelicanSinkPackages);
  const rows = options.activeOnly
    ? await query.where(eq(pelicanSinkPackages.isActive, true)).orderBy(asc(pelicanSinkPackages.sinkCode))
    : await query.orderBy(asc(pelicanSinkPackages.sinkCode));
  return loadPackageViews(db, rows);
}

/** The active package whose sink is this exact catalog row, if any. */
export async function packageForSinkProduct(db: Db, sinkProductId: number): Promise<SinkGridPackageView | null> {
  const rows = await db
    .select()
    .from(pelicanSinkPackages)
    .where(and(eq(pelicanSinkPackages.sinkProductId, sinkProductId), eq(pelicanSinkPackages.isActive, true)))
    .limit(1);
  const views = await loadPackageViews(db, rows);
  return views[0] ?? null;
}

/** Grids that belong to an active package must survive a saved-design reload. */
export async function activePackageGridIds(db: Db): Promise<number[]> {
  const rows = await db
    .select({ gridProductId: pelicanSinkPackages.gridProductId })
    .from(pelicanSinkPackages)
    .where(eq(pelicanSinkPackages.isActive, true));
  return Array.from(new Set(rows.map((row) => row.gridProductId)));
}

/** Sinks in the active catalog with no grid that names their model (admin gaps). */
export async function sinkGridGaps(db: Db): Promise<Array<{ sinkCode: string; reason: string }>> {
  const products = await db
    .select({
      id: pelicanProducts.id,
      pelicanCode: pelicanProducts.pelicanCode,
      name: pelicanProducts.name,
      category: pelicanProducts.category,
      subCategory: pelicanProducts.subCategory,
      description: pelicanProducts.description,
    })
    .from(pelicanProducts)
    .where(eq(pelicanProducts.isActive, true));
  return discoverSinkGridPairs(products).unpaired;
}

/**
 * Discover membership from the live catalog and upsert it. Existing rows keep
 * their admin `isActive` switch; only the member pointers are refreshed.
 */
export async function rebuildSinkPackages(
  db: Db,
  updatedByOpenId?: string | null,
): Promise<{
  discovered: number;
  saved: number;
  unpaired: Array<{ sinkCode: string; reason: string }>;
}> {
  const products = await db
    .select({
      id: pelicanProducts.id,
      pelicanCode: pelicanProducts.pelicanCode,
      name: pelicanProducts.name,
      category: pelicanProducts.category,
      subCategory: pelicanProducts.subCategory,
      description: pelicanProducts.description,
    })
    .from(pelicanProducts)
    .where(eq(pelicanProducts.isActive, true));
  const idBySink = new Map<string, number>();
  const idByGridCode = new Map<string, number>();
  for (const row of products) {
    if (!idBySink.has(row.name)) idBySink.set(row.name, row.id);
    if (!idByGridCode.has(row.pelicanCode)) idByGridCode.set(row.pelicanCode, row.id);
  }
  const discovered = discoverSinkGridPairs(products);

  let saved = 0;
  for (const pair of discovered.pairs) {
    const sinkProductId = idBySink.get(pair.sinkCode);
    const gridProductId = idByGridCode.get(pair.gridCode);
    if (!sinkProductId || !gridProductId) continue;
    await db
      .insert(pelicanSinkPackages)
      .values({
        sinkCode: pair.sinkCode,
        sinkProductId,
        gridCode: pair.gridCode,
        gridProductId,
        updatedByOpenId: updatedByOpenId ?? null,
      })
      .onDuplicateKeyUpdate({
        set: {
          sinkProductId,
          gridCode: pair.gridCode,
          gridProductId,
          updatedByOpenId: updatedByOpenId ?? null,
          updatedAt: new Date(),
        },
      });
    saved += 1;
  }
  return { discovered: discovered.pairs.length, saved, unpaired: discovered.unpaired };
}
