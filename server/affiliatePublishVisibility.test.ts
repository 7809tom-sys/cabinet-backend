import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("affiliate publish visibility", () => {
  it("resolves the closet program from the Saunders vendor, not any vendor", () => {
    const source = read("server/lib/affiliateFeaturePublish.ts");
    expect(source).toContain('CLOSET_VENDOR_SOURCE_KEY = "saunders-closets"');
    expect(source).toContain("isApproved !== false");
    expect(source).toContain("affiliateFeatureAvailability");
    expect(source).toContain('featureKeys[0] === "closet_studio"');
  });

  it("returns the server-computed feature map to the affiliate dashboard", () => {
    const source = read("server/routers/affiliates.ts");
    expect(source).toContain("features: availability.features");
    expect(source).toContain("platformCatalogs: availability.platformCatalogs");
  });
});
