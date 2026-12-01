/**
 * Sink + bottom-grid package add-on.
 *
 * A Pelican sink and the bottom grid that names its model are sold as one
 * add-on package (Tom, Nov 30 2026): the package price is the sum of the two
 * members' own sell prices. The server resolves membership and the price, so
 * this control never computes cost or a markup on the client.
 *
 * Opt-in, never automatic: a shopper who already owns the grid must be able to
 * buy the sink alone. Checking the box adds the grid as its own real catalog
 * surface (its own SKU, price and freight profile) marked with `packageCode`,
 * which is what makes the cart group the two member lines into one package.
 */
import { trpc } from "@/lib/trpc";
import type { SelectedSurface } from "./SurfacesPickerDialog";

export function money(value: number | null | undefined): string {
  return value == null ? "" : `$${value.toFixed(2)}`;
}

export function SinkGridPackageOffer({
  sinkProductId,
  selected,
  onAdd,
  onRemove,
}: {
  sinkProductId: number | null | undefined;
  selected: readonly SelectedSurface[];
  onAdd: (grid: SelectedSurface) => void;
  onRemove: (gridProductId: number) => void;
}) {
  const enabled = typeof sinkProductId === "number" && sinkProductId > 0;
  const { data, isLoading } = trpc.surfaces.sinkGridPackage.useQuery(
    { sinkProductId: sinkProductId ?? 0 },
    { enabled },
  );
  // No package, an inactive package, an unpriced member or a grid without a
  // usable shipping profile all read as "no offer" rather than a broken cart.
  if (!enabled || isLoading || !data) return null;

  const gridSelected = selected.some((surface) => surface.id === data.grid.id);
  const grid: SelectedSurface = {
    id: data.grid.id,
    pelicanCode: data.grid.pelicanCode,
    slug: data.grid.slug,
    name: data.grid.name,
    category: data.grid.category,
    subCategory: data.grid.subCategory,
    size: data.grid.size,
    imageUrl: data.grid.imageUrl,
    materialImageUrl: data.grid.materialImageUrl,
    sellPrice: data.grid.sellPrice,
    packageCode: data.packageCode,
  };

  return (
    <label
      data-testid="sink-grid-package-offer"
      className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[#a87f33]/40 bg-[#fffaf0] px-2 py-1 text-[11px] text-[#7a5c24]"
      title={`${data.packageLabel}: ${data.packageCode} plus its matching bottom grid. Package price ${money(data.packageSellPrice)}.`}
    >
      <input
        type="checkbox"
        checked={gridSelected}
        onChange={() => (gridSelected ? onRemove(grid.id) : onAdd(grid))}
        className="h-3 w-3"
        aria-label={`Add the matching bottom grid for ${data.packageCode}`}
      />
      <span className="font-semibold">Bottom grid</span>
      <span className="font-mono text-[10px]">{data.grid.pelicanCode}</span>
      <span className="ml-auto font-semibold">+{money(data.grid.sellPrice)}</span>
      <span className="text-muted-foreground">package {money(data.packageSellPrice)}</span>
    </label>
  );
}
