import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { FlipDetectionAiResult } from "./flipWallDetection";
import {
  combineFlipSliceWallLengthIn,
  flipSliceDetectionsOverlap,
  flipSliceOwnedLocalRange,
  flipWallSliceCount,
  isFlipDetectionOwnedBySlice,
  mapSliceBboxToFullPhoto,
  planFlipWallPhotoSlices,
  shouldSliceFlipWallPhoto,
  sliceFlipWallPhoto,
  stitchFlipWallSegmentDetections,
} from "./flipWallPhotoSlice";

function item(
  kind: FlipDetectionAiResult["items"][number]["kind"],
  label: string,
  bbox: [number, number, number, number],
  confidence = 0.9,
): FlipDetectionAiResult["items"][number] {
  return {
    kind,
    label,
    bbox,
    confidence,
    needsInput: false,
    needsInputReason: "",
    fronts: [],
    notes: "",
    leftIn: 0,
    widthIn: 24,
    heightIn: 34.5,
    bottomIn: 0,
  };
}

function detection(partial: Partial<FlipDetectionAiResult> & { items: FlipDetectionAiResult["items"] }): FlipDetectionAiResult {
  return {
    wall: {
      corners: [
        [0.05, 0.1],
        [0.95, 0.1],
        [0.95, 0.9],
        [0.05, 0.9],
      ],
      ceilingHeightIn: 96,
      ceilingConfidence: 0.8,
      wallConfidence: 0.9,
      notes: [],
      estimatedWallLengthIn: 72,
      ...partial.wall,
    },
    items: partial.items,
    fiducials: partial.fiducials ?? [],
    adjacentWalls: partial.adjacentWalls ?? [],
    cameraAngle: partial.cameraAngle ?? "straight_on",
    isAngleShot: partial.isAngleShot ?? false,
    angleShotReason: partial.angleShotReason ?? "",
  };
}

describe("Flip wide-photo slice planning", () => {
  it("leaves a normal single-wall photo unsliced", () => {
    expect(shouldSliceFlipWallPhoto({ width: 1200, height: 900 })).toBe(false);
    expect(shouldSliceFlipWallPhoto({ width: 1600, height: 1200 })).toBe(false);
    expect(shouldSliceFlipWallPhoto({ width: 1600, height: 900, wallLengthIn: 96 })).toBe(false);
    expect(flipWallSliceCount({ width: 1200, height: 900, wallLengthIn: 96 })).toBe(1);
    expect(shouldSliceFlipWallPhoto({ width: 1600, height: 1200, wallLengthIn: 120 })).toBe(true);
  });

  it("slices long walls and panoramas into 2–4 overlapping segments", () => {
    expect(flipWallSliceCount({ width: 1800, height: 1000, wallLengthIn: 132 })).toBe(2);
    expect(flipWallSliceCount({ width: 2200, height: 900, wallLengthIn: 180 })).toBe(3);
    expect(flipWallSliceCount({ width: 3200, height: 900, wallLengthIn: 240 })).toBe(4);
    expect(shouldSliceFlipWallPhoto({ width: 2400, height: 900 })).toBe(true);

    const slices = planFlipWallPhotoSlices({ width: 2200, height: 900, wallLengthIn: 216 });
    expect(slices).toHaveLength(3);
    expect(slices[0]!.startX).toBe(0);
    expect(slices[2]!.endX).toBe(1);
    expect(slices[0]!.endX).toBeGreaterThan(slices[1]!.startX);
    expect(slices[1]!.endX).toBeGreaterThan(slices[2]!.startX);
    const overlap = slices[0]!.endX - slices[1]!.startX;
    expect(overlap).toBeGreaterThanOrEqual(0.12);
    expect(overlap).toBeLessThanOrEqual(0.16);
  });

  it("maps a segment-local box back into full-photo coordinates", () => {
    const slice = planFlipWallPhotoSlices({ width: 2000, height: 1000, wallLengthIn: 144 })[1]!;
    const mapped = mapSliceBboxToFullPhoto([0, 0.2, 0.5, 0.3], slice);
    expect(mapped[0]).toBeCloseTo(slice.startX, 5);
    expect(mapped[2]).toBeCloseTo(slice.width * 0.5, 5);
    expect(mapped[1]).toBeCloseTo(0.2, 5);
  });

  it("gives every slice an owned section of at most six feet inside its crop", () => {
    const slices = planFlipWallPhotoSlices({ width: 2200, height: 900, wallLengthIn: 216 });
    expect(slices).toHaveLength(3);
    for (const slice of slices) {
      expect(slice.ownedEndX - slice.ownedStartX).toBeCloseTo(1 / 3, 6);
      expect(slice.startX).toBeLessThanOrEqual(slice.ownedStartX + 1e-9);
      expect(slice.endX).toBeGreaterThanOrEqual(slice.ownedEndX - 1e-9);
    }
    const first = flipSliceOwnedLocalRange(slices[0]!);
    const last = flipSliceOwnedLocalRange(slices[2]!);
    expect(first.startX).toBeCloseTo(0, 6);
    expect(last.endX).toBeCloseTo(1, 6);
    expect(flipWallSliceCount({ width: 2200, height: 900, wallLengthIn: 300 })).toBe(5);
  });

  it("accepts owned boxes and rejects a local box whose center maps outside its owned section", () => {
    const slices = planFlipWallPhotoSlices({ width: 2000, height: 1000, wallLengthIn: 144 });
    const ownedLeft = item("base_cabinet", "Owned left", [0.1, 0.62, 0.2, 0.26]);
    const ownedRight = item("base_cabinet", "Owned right", [0.55, 0.62, 0.2, 0.26]);
    const bleedLocal = item("base_cabinet", "Bleed local", [0.82, 0.62, 0.16, 0.26]);
    expect(isFlipDetectionOwnedBySlice(ownedLeft, slices[0]!)).toBe(true);
    expect(isFlipDetectionOwnedBySlice(ownedRight, slices[1]!)).toBe(true);
    expect(isFlipDetectionOwnedBySlice(bleedLocal, slices[0]!)).toBe(false);
  });
});

describe("Flip wide-photo overlap deduplication and stitching", () => {
  it("treats a cabinet split across a seam as one overlapping detection", () => {
    expect(
      flipSliceDetectionsOverlap(
        { kind: "base_cabinet", bbox: [0.4, 0.6, 0.12, 0.25] },
        { kind: "base_cabinet", bbox: [0.42, 0.61, 0.11, 0.24] },
      ),
    ).toBe(true);
    expect(
      flipSliceDetectionsOverlap(
        { kind: "base_cabinet", bbox: [0.1, 0.6, 0.12, 0.25] },
        { kind: "base_cabinet", bbox: [0.7, 0.6, 0.12, 0.25] },
      ),
    ).toBe(false);
  });

  it("stitches two overlapping segments into one left-to-right wall without double-counting the seam cabinet", () => {
    const slices = planFlipWallPhotoSlices({ width: 2000, height: 1000, wallLengthIn: 144 });
    expect(slices).toHaveLength(2);
    const left = detection({
      wall: {
        corners: [
          [0.04, 0.1],
          [0.96, 0.1],
          [0.96, 0.9],
          [0.04, 0.9],
        ],
        ceilingHeightIn: 96,
        ceilingConfidence: 0.8,
        wallConfidence: 0.9,
        notes: ["Left crop"],
        estimatedWallLengthIn: 84,
      },
      items: [
        item("base_cabinet", "B24", [0.08, 0.62, 0.22, 0.26]),
        item("window", "Window", [0.78, 0.2, 0.18, 0.28], 0.8),
      ],
      adjacentWalls: [
        {
          side: "left",
          cornerAngleDeg: 90,
          label: "Left return wall",
          corners: [
            [0.0, 0.12],
            [0.08, 0.12],
            [0.08, 0.88],
            [0.0, 0.88],
          ],
          estimatedWallLengthIn: 96,
          wallConfidence: 0.8,
          items: [],
        },
      ],
    });
    const right = detection({
      wall: {
        corners: [
          [0.04, 0.1],
          [0.96, 0.1],
          [0.96, 0.9],
          [0.04, 0.9],
        ],
        ceilingHeightIn: 96,
        ceilingConfidence: 0.8,
        wallConfidence: 0.88,
        notes: ["Right crop"],
        estimatedWallLengthIn: 84,
      },
      items: [
        item("window", "Window", [0.04, 0.2, 0.18, 0.28], 0.92),
        item("range", "Range", [0.55, 0.62, 0.28, 0.26]),
      ],
      adjacentWalls: [
        {
          side: "right",
          cornerAngleDeg: 45,
          label: "Right return wall",
          corners: [
            [0.9, 0.12],
            [0.99, 0.12],
            [0.99, 0.88],
            [0.9, 0.88],
          ],
          estimatedWallLengthIn: 72,
          wallConfidence: 0.81,
          items: [],
        },
      ],
    });

    const stitched = stitchFlipWallSegmentDetections(
      [
        { slice: slices[0]!, detection: left },
        { slice: slices[1]!, detection: right },
      ],
      { wallLengthIn: 144 },
    );

    expect(stitched.items.map((entry) => entry.label)).toEqual(["B24", "Window", "Range"]);
    expect(stitched.items.filter((entry) => entry.kind === "window")).toHaveLength(1);
    expect(stitched.items[1]!.confidence).toBe(0.92);
    expect(stitched.wall.estimatedWallLengthIn).toBe(144);
    expect(stitched.adjacentWalls).toHaveLength(2);
    expect(stitched.adjacentWalls?.map((wall) => wall.cornerAngleDeg)).toEqual([90, 45]);
    expect(stitched.wall.corners[0]![0]).toBeLessThan(stitched.wall.corners[1]![0]);
    expect(stitched.items[0]!.bbox[0]).toBeLessThan(stitched.items[2]!.bbox[0]);
    expect(combineFlipSliceWallLengthIn(
      [
        { slice: slices[0]!, detection: left },
        { slice: slices[1]!, detection: right },
      ],
      144,
    )).toBe(144);
  });

  it("drops a detection whose center belongs to the neighboring six-foot segment", () => {
    const slices = planFlipWallPhotoSlices({ width: 2000, height: 1000, wallLengthIn: 144 });
    const left = detection({
      wall: { estimatedWallLengthIn: 84 },
      items: [
        item("base_cabinet", "Owned left", [0.1, 0.62, 0.2, 0.26]),
        item("base_cabinet", "Bleed to right", [0.82, 0.62, 0.16, 0.26]),
      ],
    });
    const right = detection({
      wall: { estimatedWallLengthIn: 84 },
      items: [item("range", "Right range", [0.55, 0.62, 0.28, 0.26])],
    });
    const stitched = stitchFlipWallSegmentDetections(
      [
        { slice: slices[0]!, detection: left },
        { slice: slices[1]!, detection: right },
      ],
      { wallLengthIn: 144 },
    );
    expect(stitched.items.map((entry) => entry.label)).not.toContain("Bleed to right");
    expect(stitched.items.map((entry) => entry.label)).toContain("Owned left");
    expect(stitched.wall.notes.some((note) => /outside their owned six-foot wall section/i.test(note))).toBe(
      true,
    );
  });

  it("physically crops a wide JPEG into overlapping segments", async () => {
    const source = await sharp({
      create: { width: 2000, height: 900, channels: 3, background: "#d8cfc0" },
    })
      .jpeg()
      .toBuffer();
    const slices = planFlipWallPhotoSlices({ width: 2000, height: 900, wallLengthIn: 180 });
    const cropped = await sliceFlipWallPhoto(source, slices);
    expect(cropped).toHaveLength(3);
    expect(cropped[0]!.pixelWidth).toBeLessThan(2000);
    expect(cropped.reduce((sum, slice) => sum + slice.pixelWidth, 0)).toBeGreaterThan(2000);
    expect(cropped.every((slice) => slice.dataUrl.startsWith("data:image/jpeg;base64,"))).toBe(true);
  });
});
