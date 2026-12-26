import { describe, expect, it } from "vitest";
import { buildFlipDesignerLayout, healFlipHairlineOverlaps } from "../flip/designerLayout";
import { buildFlipWallDetection, flipInchWidthsAreUniformGuess } from "./flipWallDetection";

/**
 * Sideboard wall from live test projects 60013 and 60014 (Dec 26 2026): two
 * glass hutches standing on the counter over a run of base cabinets.
 */
type Row = { label: string; left: number; box: number; inches: number; kind?: string; notes?: string };

const WALL = 160;
const CEILING = 96;
const front = (kind: string, left: number, width: number, bottom: number, height: number) => ({
  kind,
  label: kind,
  bbox: [left / WALL, 1 - (bottom + height) / CEILING, width / WALL, height / CEILING],
  confidence: 0.97,
  needsInput: false,
  needsInputReason: "",
});

function detect(rows: Row[], hutch: { bottom: number; height: number }) {
  return buildFlipWallDetection(
    {
      wall: {
        corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
        ceilingHeightIn: CEILING,
        ceilingConfidence: 0.8,
        wallConfidence: 0.95,
        notes: [],
        estimatedWallLengthIn: WALL,
      },
      items: rows.map((row) => {
        const upper = row.kind === "wall_cabinet";
        const bottom = upper ? hutch.bottom : 0;
        const height = upper ? hutch.height : 34.5;
        return {
          kind: row.kind ?? "base_cabinet",
          label: row.label,
          notes: row.notes ?? "",
          bbox: [row.left / WALL, 1 - (bottom + height) / CEILING, row.box / WALL, height / CEILING],
          leftIn: row.left,
          widthIn: row.inches,
          heightIn: height,
          bottomIn: bottom,
          confidence: 0.98,
          needsInput: false,
          needsInputReason: "",
          fronts: upper
            ? [
                front("door", row.left, row.box / 2, bottom, height),
                front("door", row.left + row.box / 2, row.box / 2, bottom, height),
              ]
            : [front("drawer_front", row.left, row.box, 28, 6)],
        };
      }),
      fiducials: [],
      adjacentWalls: [],
      cameraAngle: "straight_on",
      isAngleShot: false,
      angleShotReason: "",
    } as never,
    { wallLengthIn: undefined, suppliedCeilingHeightIn: null, isAda: false, tapeConfirmed: false },
  );
}

const allThirty: Row[] = [
  { label: "hutch_left", kind: "wall_cabinet", left: 5, box: 31.5, inches: 30, notes: "Glass hutch directly above base_1." },
  { label: "base_1", left: 5, box: 31.5, inches: 30 },
  { label: "base_2", left: 36.5, box: 23.6, inches: 30 },
  { label: "base_3", left: 60.1, box: 22.75, inches: 30 },
  { label: "base_4", left: 82.85, box: 42.4, inches: 30 },
  { label: "base_5", left: 125.25, box: 24, inches: 30 },
  { label: "hutch_right", kind: "wall_cabinet", left: 119, box: 29.5, inches: 30, notes: "Sits over base_5 on the counter." },
];

describe("Flip hutch wall (live projects 60013 and 60014)", () => {
  it("measures the photo when the AI answers 30 in for every cabinet", () => {
    const widths = detect(allThirty, { bottom: 36, height: 47 }).items
      .filter((item) => item.kind === "base_cabinet")
      .map((item) => item.widthIn);
    expect(widths).toEqual([30, 24, 24, 42, 24]);
  });

  it("keeps hutches on the counter at full height instead of 18 in at 54 in", () => {
    const hutches = detect(allThirty, { bottom: 36, height: 47 }).items.filter((item) => item.kind === "wall_cabinet");
    expect(hutches).toHaveLength(2);
    for (const hutch of hutches) {
      expect(hutch.bottomIn).toBe(36);
      expect(hutch.heightIn).toBe(48);
    }
  });

  it("never lists a door or drawer larger than its cabinet", () => {
    for (const item of detect(allThirty, { bottom: 36, height: 47 }).items) {
      for (const panel of item.fronts) {
        expect(panel.widthIn!).toBeLessThanOrEqual(item.widthIn! + 0.001);
        expect(panel.heightIn!).toBeLessThanOrEqual(item.heightIn! + 0.001);
      }
      const doors = item.fronts.filter((panel) => panel.kind === "door");
      expect(doors.reduce((sum, door) => sum + door.widthIn!, 0)).toBeLessThanOrEqual(item.widthIn! + 0.01);
    }
  });

  it("does not invent a 44 5/8 in base cabinet", () => {
    const rows = allThirty.map((row) => ({ ...row, inches: row.box }));
    rows[4] = { ...rows[4]!, box: 44.6, inches: 44.6 };
    rows[5] = { ...rows[5]!, left: 127.45 };
    const base4 = detect(rows, { bottom: 36, height: 42 }).items.find((item) => item.label === "base_4");
    expect(base4?.widthIn).toBe(42);
  });

  it("still treats a real over-the-range box as a short bridge", () => {
    const rows: Row[] = [
      { label: "base_1", left: 0, box: 36, inches: 36 },
      { label: "Range", kind: "range", left: 36, box: 30, inches: 30 },
      { label: "Cabinet over range", kind: "wall_cabinet", left: 36, box: 30, inches: 30 },
    ];
    const bridge = detect(rows, { bottom: 66, height: 17 }).items.find((item) => /over range/i.test(item.label));
    expect(bridge?.heightIn).toBeLessThanOrEqual(18);
  });

  it("sends every cabinet to the designer with no hairline overlap", () => {
    const walls = [
      {
        id: 1,
        kind: "back",
        label: "Back Wall",
        lengthIn: 180,
        items: [
          { id: 1, kind: "base_cabinet", label: "base_4", leftIn: 95.72, widthIn: 44.6, heightIn: 34.5, bottomIn: 0, needsInput: false },
          { id: 2, kind: "base_cabinet", label: "base_5", leftIn: 140.25, widthIn: 27, heightIn: 34.5, bottomIn: 0, needsInput: false },
          { id: 3, kind: "wall_cabinet", label: "hutch", leftIn: 134.6, widthIn: 30, heightIn: 48, bottomIn: 36, needsInput: false },
        ],
      },
    ];
    const layout = buildFlipDesignerLayout({ width: 180, depth: 120, isAda: false, flipIntake: {} as never, walls: walls as never });
    const [a, b, hutch] = layout.placedCabinets;
    expect(layout.placedCabinets).toHaveLength(3);
    expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width - 0.0005);
    expect(hutch).toMatchObject({ mountBottom: 36, mountBottomAdjusted: true });
  });

  it("heals only hairline overlaps and stays inside the wall", () => {
    const item = (leftIn: number, widthIn: number) => ({ kind: "base_cabinet", label: "b", leftIn, widthIn }) as never;
    const healed = healFlipHairlineOverlaps([item(0, 30.25), item(30, 30)], 60) as Array<{ leftIn: number; widthIn: number }>;
    expect(healed[1]!.leftIn + healed[1]!.widthIn).toBeLessThanOrEqual(60.001);
    expect(healed[1]!.leftIn).toBeGreaterThanOrEqual(healed[0]!.leftIn + healed[0]!.widthIn - 0.001);
    const real = healFlipHairlineOverlaps([item(0, 30), item(20, 30)], 60) as Array<{ leftIn: number }>;
    expect(real[1]!.leftIn).toBe(20);
  });

  it("only calls widths a guess when the photo boxes disagree", () => {
    const same = [30, 30, 30].map((boxWidthIn) => ({ inchWidthIn: 30, boxWidthIn }));
    expect(flipInchWidthsAreUniformGuess(same)).toBe(false);
    expect(flipInchWidthsAreUniformGuess([24, 30, 42].map((boxWidthIn) => ({ inchWidthIn: 30, boxWidthIn })))).toBe(true);
  });
});
