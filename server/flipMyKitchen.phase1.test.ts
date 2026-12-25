import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadFlipRefaceReadiness } from "./routers/flipMyKitchen";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("Flip My Kitchen Phase 1 server guards", () => {
  it("starts both switches Off and blocks Reface going live without a supplier and real prices", async () => {
    const schema = read("drizzle/schema.ts");
    expect(schema).toMatch(/featureState: mysqlEnum\("featureState", \["off", "test", "on"\]\)\.default\("off"\)/);
    expect(schema).toMatch(/refaceState: mysqlEnum\("refaceState", \["off", "test", "on"\]\)\.default\("off"\)/);
    await expect(loadFlipRefaceReadiness()).resolves.toMatchObject({ ready: false });
  });

  it("puts the owner check on every switch and tester mutation", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("Only the owner can change Flip My Kitchen switches.");
    expect(source).toContain("Reface can only go live while Flip My Kitchen is On.");
    expect(source).toContain("Turn on Flip My Kitchen before turning on Reface.");
    expect(source).toContain("isOwnerIdentity");
    expect(source.match(/requireOwner\(ctx\.user\)/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it("keeps photos private, strips metadata and requires signed reads", () => {
    const router = read("server/routers/flipMyKitchen.ts");
    const storage = read("server/storage.ts");
    const photo = read("server/lib/flipPhoto.ts");
    expect(storage).toContain('"flip-my-kitchen/"');
    expect(router).toContain("flip-my-kitchen/u${ctx.user.id}/p${project.id}/w${input.wallId}/");
    expect(photo).toContain('.rotate()');
    expect(photo).toContain('.jpeg({ quality: 86 })');
    expect(photo).not.toContain('.withMetadata(');
    expect(router).toContain("storageGetSignedUrl");
    expect(router).not.toContain("storageKey: row.storageKey");
  });

  it("accepts explicit island, peninsula, and perimeter wall kinds on wall CRUD", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const shared = read("shared/flipMyKitchen.ts");
    expect(shared).toContain('"island"');
    expect(shared).toContain('"peninsula"');
    expect(source).toContain("z.enum(FLIP_WALL_KINDS)");
    expect(source).toContain("persistFlipWallKind");
    expect(source).toContain("resolveFlipWallKind");
    expect(source).toContain("kitchenShape");
    expect(source).toContain("wallConnections");
  });

  it("opens the designer from photographed walls and skips empty walls without photos", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const shared = read("shared/flipMyKitchen.ts");
    expect(source).toContain("resolveFlipDesignerRoom");
    expect(source).toContain("photoCount: photoCountByWall.get(wall.id) ?? 0");
    expect(source).not.toContain("Add a photo for ${missingPhoto.label} before opening the designer.");
    expect(source).not.toContain("Measure ${unmeasured.label} with a tape measure and check the confirmation");
    expect(shared).toContain("Add a photo for at least one wall before opening the designer.");
    expect(shared).toContain("FLIP_DEFAULT_ROOM_DIMENSION_IN = 120");
    expect(source).toContain("layoutSource: \"flip-my-kitchen\"");
    expect(source).toContain("isTest: project.isTest");
    expect(source).toContain("`[TEST] ${project.name}`");
  });

  it("marks test designs and filters them out of the sales forecast and distributor analytics", () => {
    const schema = read("drizzle/schema.ts");
    const forecast = read("server/salesForecast/load.ts");
    const analytics = read("server/routers/analytics.ts");
    const design = read("server/routers/design.ts");
    expect(schema).toContain('isTest: boolean("isTest").default(false).notNull()');
    expect(forecast).toContain("eq(kitchenDesigns.isTest, false)");
    expect(analytics).toContain("eq(kitchenDesigns.isTest, false)");
    expect(design).toContain("existing[0].isTest");
  });
});
