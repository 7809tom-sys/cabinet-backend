import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyHomography,
  buildFlipWallDetection,
  mapBoxToWall,
  sanitizeWallQuad,
  solveHomography,
  type FlipDetectionAiResult,
} from "./lib/flipWallDetection";
import {
  flipConfidenceBand,
  sortFlipLayoutItems,
  summarizeFlipWallRun,
} from "../shared/flipLayout";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

function sampleAi(overrides: Partial<FlipDetectionAiResult["items"][number]> = {}): FlipDetectionAiResult {
  const base: FlipDetectionAiResult["items"][number] = {
    kind: "base_cabinet",
    label: "Base cabinet",
    bbox: [0.2, 0.64, 0.2, 0.26],
    confidence: 0.92,
    needsInput: false,
    needsInputReason: "",
    fronts: [
      {
        kind: "door",
        label: "Door",
        bbox: [0.2, 0.64, 0.1, 0.26],
        confidence: 0.9,
        needsInput: false,
        needsInputReason: "",
      },
    ],
    notes: "Clear cabinet.",
  };
  return {
    wall: {
      corners: [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.9, 0.9],
        [0.1, 0.9],
      ],
      ceilingHeightIn: 96,
      ceilingConfidence: 0.8,
      wallConfidence: 0.87,
      notes: ["Straight-on photo."],
    },
    items: [{ ...base, ...overrides }],
  };
}

describe("Flip My Kitchen Phase 2 geometry and layout", () => {
  it("solves a wall homography and removes camera perspective before measuring", () => {
    const source: Array<[number, number]> = [
      [0.12, 0.16],
      [0.88, 0.1],
      [0.91, 0.82],
      [0.08, 0.88],
    ];
    const destination: Array<[number, number]> = [
      [0, 0],
      [120, 0],
      [120, 96],
      [0, 96],
    ];
    const homography = solveHomography(source, destination);
    expect(homography).not.toBeNull();
    for (let index = 0; index < 4; index += 1) {
      const point = applyHomography(homography!, [source[index][0], source[index][1]]);
      expect(point).not.toBeNull();
      expect(point![0]).toBeCloseTo(destination[index][0], 6);
      expect(point![1]).toBeCloseTo(destination[index][1], 6);
    }
    const straightHomography = solveHomography(
      [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.9, 0.9],
        [0.1, 0.9],
      ],
      [
        [0, 0],
        [120, 0],
        [120, 96],
        [0, 96],
      ],
    );
    expect(straightHomography).not.toBeNull();
    const fullWall = mapBoxToWall([0.1, 0.1, 0.8, 0.8], straightHomography!, 120, 96);
    expect(fullWall).not.toBeNull();
    expect(fullWall!.leftIn).toBeCloseTo(0, 2);
    expect(fullWall!.widthIn).toBeCloseTo(120, 2);
    expect(fullWall!.heightIn).toBeCloseTo(96, 2);
  });

  it("uses the tape wall width and ceiling height for raw inches, then calibrates the live cabinet width", () => {
    const ai = sampleAi({
      bbox: [0.2, 0.64, 0.2, 0.26],
    });
    const layout = buildFlipWallDetection(ai, {
      wallLengthIn: 121,
      suppliedCeilingHeightIn: null,
    });
    const base = layout.items[0]!;
    expect(base.leftIn).toBeCloseTo(15.125, 3);
    expect(base.aiWidthIn).toBeCloseTo(30.25, 3);
    expect(base.widthIn).toBe(30);
    expect(base.heightIn).toBe(34.5);
    expect(base.aiHeightIn).toBeCloseTo(31.2, 3);
    expect(base.bottomIn).toBe(0);
    expect(base.tapeConfirmed).toBe(false);
    expect(base.source).toBe("ai");
    expect(base.fronts).toHaveLength(1);
    expect(base.fronts[0]!.aiWidthIn).toBeCloseTo(15.125, 3);
    expect(base.fronts[0]!.widthIn).toBeCloseTo(15, 3);
    // The box leaves out the toe kick, so a full-height door is the 30 in above it.
    expect(base.fronts[0]!.heightIn).toBeCloseTo(30, 3);
    expect(base.fronts[0]!.source).toBe("ai");
    expect(base.fronts[0]!.tapeConfirmed).toBe(false);
  });

  it("keeps wall-cabinet bottom height from the photo instead of flooring it", () => {
    const ai = sampleAi({
      kind: "wall_cabinet",
      label: "Wall cabinet",
      bbox: [0.5, 0.2, 0.25, 0.2],
    });
    const layout = buildFlipWallDetection(ai, {
      wallLengthIn: 120,
      suppliedCeilingHeightIn: 96,
    });
    const cabinet = layout.items[0]!;
    expect(cabinet.leftIn).toBeCloseTo(60, 3);
    expect(cabinet.aiWidthIn).toBeCloseTo(37.5, 3);
    expect(cabinet.widthIn).toBe(36);
    expect(cabinet.heightIn).toBeCloseTo(24, 3);
    expect(cabinet.bottomIn).toBeCloseTo(60, 3);
  });

  it("locks a stretched range to 30 in while keeping the original AI width", () => {
    const ai = sampleAi({
      kind: "range",
      label: "Range",
      bbox: [0.2, 0.64, 0.233, 0.26],
      fronts: [],
    });
    const layout = buildFlipWallDetection(ai, {
      wallLengthIn: 120,
      suppliedCeilingHeightIn: 96,
    });
    const range = layout.items[0]!;
    expect(range.kind).toBe("range");
    expect(range.aiWidthIn).toBeGreaterThan(32);
    expect(range.widthIn).toBe(30);
    expect(layout.notes.join(" ")).toContain("Kitchen-logic calibration");
  });

  it("keeps original AI dimensions while the customer can change the live values", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("aiWidthIn: existing ? decimalOrNull(numeric(existing.aiWidthIn)) : null");
    expect(source).toContain("aiHeightIn: existing ? decimalOrNull(numeric(existing.aiHeightIn)) : null");
    expect(source).toContain("aiLeftIn: existing ? decimalOrNull(numeric(existing.aiLeftIn)) : null");
    expect(source).toContain("confidence: prior?.confidence ?? 1");
    expect(source).toContain('source: prior ? prior.source ?? "ai" : "customer"');
  });

  it("turns an unreadable or hidden object into a needs-input item rather than inventing a size", () => {
    const ai = sampleAi({
      kind: "unknown",
      label: "Hidden cabinet",
      bbox: [0, 0, 0, 0],
      needsInputReason: "Blocked by the island.",
    });
    const layout = buildFlipWallDetection(ai, {
      wallLengthIn: 120,
      suppliedCeilingHeightIn: 96,
    });
    const item = layout.items[0]!;
    expect(item.kind).toBe("unknown");
    expect(item.needsInput).toBe(true);
    expect(item.needsInputReason).toContain("Blocked by the island.");
    expect(item.leftIn).toBeNull();
    expect(item.widthIn).toBeNull();
    expect(item.heightIn).toBeNull();
  });

  it("falls back to the full photo and lowers wall confidence when corners are unusable", () => {
    const ai = sampleAi();
    ai.wall.corners = [[0, 0], [1, 0], [1, 1]];
    const layout = buildFlipWallDetection(ai, {
      wallLengthIn: 120,
      suppliedCeilingHeightIn: 96,
    });
    expect(sanitizeWallQuad(ai.wall.corners)).toBeNull();
    expect(layout.wallConfidence).toBeLessThanOrEqual(0.4);
    expect(layout.notes.join(" ")).toContain("could not identify the wall corners");
    expect(layout.ceilingHeightIn).toBe(96);
  });

  it("uses the customer's ceiling height over the AI estimate, and reports the fallback honestly", () => {
    const ai = sampleAi();
    const customer = buildFlipWallDetection(ai, {
      wallLengthIn: 120,
      suppliedCeilingHeightIn: 108,
    });
    expect(customer.ceilingHeightIn).toBe(108);
    expect(customer.ceilingSource).toBe("customer");
    expect(customer.ceilingConfidence).toBe(1);

    const defaulted = buildFlipWallDetection(
      { ...ai, wall: { ...ai.wall, ceilingHeightIn: 30, ceilingConfidence: 0 } },
      { wallLengthIn: 120, suppliedCeilingHeightIn: null },
    );
    expect(defaulted.ceilingHeightIn).toBe(96);
    expect(defaulted.ceilingSource).toBe("default");
    expect(defaulted.notes.join(" ")).toContain("96 in was used for scaling");
  });

  it("flags a base run that does not account for the wall after real door openings", () => {
    const balanced = summarizeFlipWallRun(
      [
        { kind: "base_cabinet", widthIn: 24, needsInput: false },
        { kind: "range", widthIn: 30, needsInput: false },
        { kind: "base_filler", widthIn: 3, needsInput: false },
        { kind: "door_opening", widthIn: 36, needsInput: false },
      ],
      93,
    );
    expect(balanced.targetIn).toBe(57);
    expect(balanced.baseCoveredIn).toBe(57);
    expect(balanced.gapIn).toBe(0);
    expect(balanced.overIn).toBe(0);

    const short = summarizeFlipWallRun(
      [{ kind: "base_cabinet", widthIn: 24, needsInput: false }],
      120,
    );
    expect(short.targetIn).toBe(120);
    expect(short.gapIn).toBe(96);

    const over = summarizeFlipWallRun(
      [
        { kind: "base_cabinet", widthIn: 90, needsInput: false },
        { kind: "refrigerator", widthIn: 36, needsInput: false },
      ],
      120,
    );
    expect(over.overIn).toBe(6);
  });

  it("orders needs-input first, then lowest confidence, and keeps confidence bands explicit", () => {
    const sorted = sortFlipLayoutItems([
      { label: "high", confidence: 0.95, needsInput: false, leftIn: 0 },
      { label: "unknown", confidence: 0.99, needsInput: true, leftIn: 50 },
      { label: "low", confidence: 0.42, needsInput: false, leftIn: 20 },
    ]);
    expect(sorted.map((item) => item.label)).toEqual(["unknown", "low", "high"]);
    expect(flipConfidenceBand(0.95)).toBe("high");
    expect(flipConfidenceBand(0.7)).toBe("medium");
    expect(flipConfidenceBand(0.4)).toBe("low");
  });
});

describe("Flip My Kitchen Phase 2 server integration", () => {
  it("adds the detection tables and migration without touching Phase 1 tables", () => {
    const schema = read("drizzle/schema.ts");
    const migration = read("docs/sql/0322_flip_my_kitchen_phase2.tidb.sql");
    expect(schema).toContain('mysqlTable("flip_wall_detections"');
    expect(schema).toContain('mysqlTable("flip_detected_items"');
    expect(schema).toContain('uniqueIndex("flip_wall_detections_wall_uq")');
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_wall_detections");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS cabinet_dealz.flip_detected_items");
    expect(migration).toContain("aiWidthIn DECIMAL(8,3)");
  });

  it("fetches the private photo server-side and never creates a public URL for the AI", () => {
    const router = read("server/routers/flipMyKitchen.ts");
    const ai = read("server/lib/flipWallDetection.ts");
    expect(router).toContain("storageFetchObject(photo.storageKey)");
    expect(router).toContain("data:${photo.mimeType || \"image/jpeg\"};base64,");
    expect(router).not.toContain("storageGetSignedUrl(photo.storageKey");
    expect(ai).toContain("Do not include countertops, backsplash, floor, ceiling, decor, people, or loose objects on a counter.");
    expect(ai).toContain("Do not invent hidden cabinets or measurements");
    expect(ai).toContain("Do not round to standard cabinet sizes");
  });

  it("has detect and correction routes with neighbour-safe save validation", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("detectWall: protectedProcedure");
    expect(source).toContain("saveDetection: protectedProcedure");
    expect(source).toContain("Detect this wall before correcting its layout.");
    expect(source).toContain("One detected item no longer exists. Reload the layout and try again.");
    expect(source).toContain("A door or drawer front was sent twice.");
    expect(source).toContain("recordDetectionFailure(db,");
  });

  it("invalidates detection when its wall photo is replaced or deleted", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("await deleteWallDetection(db, row.photo.wallId);");
    expect(source.match(/await deleteWallDetection\(/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("copies detected windows and door openings into the existing room format when the first room opens", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const layout = read("server/flip/designerLayout.ts");
    expect(source).toContain("buildFlipDesignerLayout");
    expect(layout).toContain("const ceiling = positive(input.ceilingHeightIn) ?? 96;");
    expect(layout).toContain("back: \"top\"");
    expect(layout).toContain("sideLength - clampedLeft - width");
    expect(layout).toContain("persistedEntities: {");
    expect(layout).toContain("openings,");
    expect(layout).toContain("label: item.label,");
    expect(layout).toContain("kind: item.kind === \"window\" ? \"window\" : \"door\"");
  });
});
