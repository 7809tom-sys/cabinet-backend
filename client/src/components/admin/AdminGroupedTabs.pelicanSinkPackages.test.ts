import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(process.cwd(), "client/src/components/admin/AdminGroupedTabs.tsx"),
  "utf8",
);

describe("Admin Pelican sink package workspace", () => {
  it("keeps the sink + bottom-grid package list reachable from Products & Catalog", () => {
    expect(source).toContain('import PelicanSinkPackagesAdmin from "@/components/admin/PelicanSinkPackagesAdmin"');
    expect(source).toContain('{ value: "pelican-sink-packages", label: "Pelican Sink Packages" }');
    expect(source).toContain('<TabsContent value="pelican-sink-packages" className="mt-6"><PelicanSinkPackagesAdmin /></TabsContent>');
  });
});
