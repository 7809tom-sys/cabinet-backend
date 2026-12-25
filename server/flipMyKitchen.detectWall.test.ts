import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { detectionStaleReasons } from "./routers/flipMyKitchen";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("Flip My Kitchen photo-only wall detection", () => {
  it("runs detectWall from a photo without requiring a tape-confirmed length", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("detectWall: protectedProcedure");
    expect(source).toContain("Add a photo for ${wall.label} before detecting it.");
    expect(source).not.toContain(
      "Measure ${wall.label} with a tape measure and check the confirmation before detecting it.",
    );
    expect(source).not.toContain("A tape-measured wall length is required before detection.");
    expect(source).toContain(
      "wallLengthIn: wallLength != null && wallLength > 0 ? wallLength : null",
    );
    expect(source).toContain("prepared.estimatedWallLengthIn");
    expect(source).toContain("tapeConfirmed: false");
    expect(source).toContain("lengthIn: estimatedLength.toFixed(3)");
  });

  it("does not mark an unconfirmed photo-estimated detection stale when lengths match", () => {
    const reasons = detectionStaleReasons(
      {
        status: "complete",
        tapeLengthIn: "118.500",
        photoId: 9,
        ceilingHeightIn: "96.000",
      },
      {
        lengthIn: "118.500",
        tapeConfirmed: false,
      },
      { ceilingHeightIn: "96.000" },
      9,
    );
    expect(reasons).toEqual([]);
  });

  it("marks detection stale when the photo changed or the wall length moved by more than half an inch", () => {
    expect(
      detectionStaleReasons(
        {
          status: "complete",
          tapeLengthIn: "120.000",
          photoId: 9,
          ceilingHeightIn: "96.000",
        },
        {
          lengthIn: "120.000",
          tapeConfirmed: false,
        },
        { ceilingHeightIn: "96.000" },
        11,
      ),
    ).toContain("The wall photo changed since detection.");

    expect(
      detectionStaleReasons(
        {
          status: "complete",
          tapeLengthIn: "120.000",
          photoId: 9,
          ceilingHeightIn: "96.000",
        },
        {
          lengthIn: "121.000",
          tapeConfirmed: false,
        },
        { ceilingHeightIn: "96.000" },
        9,
      ),
    ).toContain("The wall length changed since detection.");

    expect(
      detectionStaleReasons(
        {
          status: "complete",
          tapeLengthIn: "120.000",
          photoId: 9,
          ceilingHeightIn: "96.000",
        },
        {
          lengthIn: "120.400",
          tapeConfirmed: true,
        },
        { ceilingHeightIn: "96.000" },
        9,
      ),
    ).toEqual([]);
  });

  it("still requires a photo on the wall being detected and does not require detecting empty walls", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("Add a photo for ${wall.label} before detecting it.");
    expect(source).toContain("resolveFlipDesignerRoom");
    expect(source).not.toContain("walls.length < 2");
  });

  it("keeps tape-confirmed detection wired to the supplied wall length", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const detector = read("server/lib/flipWallDetection.ts");
    expect(source).toContain("wallLengthIn: wallLength != null && wallLength > 0 ? wallLength : null");
    expect(detector).toContain("The customer tape-measured this wall's width at");
    expect(detector).toContain("const estimatedFromPhoto = suppliedWallLengthIn == null;");
    expect(detector).not.toContain("A tape-measured wall length is required before detection.");
  });

  it("returns angle-shot warning fields on detectWall and the saved project detection payload", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const layout = read("shared/flipLayout.ts");
    expect(source).toContain("isAngleShot: prepared.isAngleShot");
    expect(source).toContain("cameraAngle: prepared.cameraAngle");
    expect(source).toContain("angleWarning: prepared.angleWarning");
    expect(source).toContain("warnings: prepared.warnings");
    expect(source).toContain("detectionSummary: flipDetectionSummary(prepared)");
    expect(source).toContain("withFlipAngleDetectionNotes(prepared.notes, prepared)");
    expect(source).toContain("readFlipAngleFromNotes");
    expect(layout).toContain("angleWarning: string | null");
    expect(layout).toContain("isAngleShot: boolean");
    expect(layout).toContain("detectionSummary: FlipDetectionSummary");
  });
});
