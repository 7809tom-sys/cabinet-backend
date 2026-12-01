import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pelicanRouter = readFileSync(resolve(process.cwd(), "server/routers/pelican.ts"), "utf8");
const surfacesRouter = readFileSync(resolve(process.cwd(), "server/routers/surfaces.ts"), "utf8");

describe("sink + grid package wiring", () => {
  it("keeps every package admin surface on adminProcedure", () => {
    expect(pelicanRouter).toContain("listSinkGridPackages: adminProcedure");
    expect(pelicanRouter).toContain("rebuildSinkGridPackages: adminProcedure");
    expect(pelicanRouter).toContain("setSinkGridPackageActive: adminProcedure");
  });

  it("offers the package as a public, readiness-gated Designer query", () => {
    expect(surfacesRouter).toContain("sinkGridPackage: publicProcedure");
    expect(surfacesRouter).toContain("pkg.readyToSell");
    // A grid added by the package must survive a saved-design reload.
    expect(surfacesRouter).toContain("activePackageGridIds(db)");
    expect(surfacesRouter).toContain("packageGrids.has(row.id)");
  });

  it("never exposes grid membership through a supplier-only procedure", () => {
    const start = pelicanRouter.indexOf("listSinkGridPackages");
    const block = pelicanRouter.slice(start, start + 4000);
    expect(block).not.toContain("supplierProfileProcedure");
  });
});
