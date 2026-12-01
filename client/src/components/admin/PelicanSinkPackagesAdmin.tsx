/**
 * Admin list for Pelican sink + bottom-grid add-on packages.
 *
 * One row per package. The package price is never stored: it is derived on every
 * read as the sum of the sink's and the grid's own sell prices, so this table
 * can only ever show the same number the Designer and cart will charge.
 *
 * "Rebuild from catalog" re-discovers membership from the shipped naming rule
 * (the grid's name is the sink model; shared grids name every model) and never
 * reactivates a package an admin turned off.
 */
import { useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

function money(value: number | null | undefined): string {
  return value == null ? "—" : `$${value.toFixed(2)}`;
}

export default function PelicanSinkPackagesAdmin() {
  const utils = trpc.useUtils();
  const [activeOnly, setActiveOnly] = useState(false);
  const { data, isLoading, error } = trpc.pelican.listSinkGridPackages.useQuery({ activeOnly });
  const rebuild = trpc.pelican.rebuildSinkGridPackages.useMutation({
    onSuccess: (result) => {
      toast.success(`Rebuilt: ${result.saved} package${result.saved === 1 ? "" : "s"} saved, ${result.unpaired.length} sink${result.unpaired.length === 1 ? "" : "s"} without a grid.`);
      void utils.pelican.listSinkGridPackages.invalidate();
    },
    onError: (mutationError) => toast.error(mutationError.message || "Could not rebuild packages."),
  });
  const setActive = trpc.pelican.setSinkGridPackageActive.useMutation({
    onSuccess: () => void utils.pelican.listSinkGridPackages.invalidate(),
    onError: (mutationError) => toast.error(mutationError.message || "Could not change the package."),
  });

  const packages = data?.packages ?? [];
  const unpaired = data?.unpaired ?? [];
  const ready = packages.filter((pkg) => pkg.readyToSell).length;
  const blocked = packages.length - ready;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Sink + bottom grid packages</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            The sink and the grid that names its model are sold as one add-on. Package sell = the sum of the two
            members&apos; own sell prices; the price is derived on every read and never stored.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={activeOnly} onCheckedChange={setActiveOnly} aria-label="Show active packages only" />
            Active only
          </label>
          <Button onClick={() => rebuild.mutate()} disabled={rebuild.isPending}>
            {rebuild.isPending ? "Rebuilding…" : "Rebuild from catalog"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="outline">{packages.length} packages</Badge>
          <Badge variant="outline">{ready} ready to sell</Badge>
          {blocked > 0 && <Badge variant="destructive">{blocked} blocked</Badge>}
          <Badge variant={unpaired.length > 0 ? "destructive" : "outline"}>{unpaired.length} sinks without a grid</Badge>
        </div>

        {isLoading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Spinner /> Loading packages…</div>
        ) : error ? (
          <p className="py-6 text-sm text-destructive">{error.message}</p>
        ) : packages.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            No packages stored yet. Choose <strong>Rebuild from catalog</strong> to pair every sink with the bottom
            grid that names its model.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Package (sink)</TableHead>
                  <TableHead>Bottom grid</TableHead>
                  <TableHead>Sink cost</TableHead>
                  <TableHead>Grid cost</TableHead>
                  <TableHead>Package cost</TableHead>
                  <TableHead>Package sell</TableHead>
                  <TableHead>Shipping</TableHead>
                  <TableHead className="text-right">Active</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {packages.map((pkg) => (
                  <TableRow key={pkg.id}>
                    <TableCell>
                      <div className="font-mono text-xs font-semibold">{pkg.packageCode}</div>
                      <div className="text-xs text-muted-foreground">{pkg.sink.name}</div>
                    </TableCell>
                    <TableCell>
                      <div className="font-mono text-xs">{pkg.grid.code}</div>
                      <div className="text-xs text-muted-foreground">{pkg.grid.subCategory ?? pkg.grid.category}</div>
                    </TableCell>
                    <TableCell className="text-xs">{money(pkg.sink.cost)}</TableCell>
                    <TableCell className="text-xs">{money(pkg.grid.cost)}</TableCell>
                    <TableCell className="text-xs">{money(pkg.packageCost)}</TableCell>
                    <TableCell className="text-sm font-semibold">{money(pkg.packageSellPrice)}</TableCell>
                    <TableCell>
                      {pkg.readyToSell ? (
                        <Badge variant="secondary">Ready</Badge>
                      ) : (
                        <Badge variant="destructive" title={pkg.blockedReason ?? undefined}>
                          {pkg.grid.shippingReady === false ? "No grid freight profile" : "Blocked"}
                        </Badge>
                      )}
                      {!pkg.readyToSell && pkg.blockedReason && (
                        <div className="mt-1 max-w-[240px] text-[11px] leading-snug text-muted-foreground">{pkg.blockedReason}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Switch
                        checked={pkg.isActive}
                        disabled={setActive.isPending}
                        onCheckedChange={(checked) => setActive.mutate({ sinkCode: pkg.packageCode, isActive: checked })}
                        aria-label={`Turn ${pkg.packageCode} package ${pkg.isActive ? "off" : "on"}`}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {unpaired.length > 0 && (
          <details className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              Sinks with no bottom grid ({unpaired.length})
            </summary>
            <ul className="mt-2 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
              {unpaired.map((entry) => (
                <li key={entry.sinkCode} className="font-mono">{entry.sinkCode}</li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              These need a Pelican catalog row named after the sink model before a package can exist.
            </p>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
