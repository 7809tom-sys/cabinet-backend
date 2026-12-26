import { describe, expect, it } from "vitest";
import { buildFlipDesignerLayout, healFlipHairlineOverlaps } from "../flip/designerLayout";
import type { FlipPreparedItem } from "./flipWallDetection";
import { calibrateFlipKitchenDetection, flipEndToMiddleRatio } from "./flipKitchenCalibration";
import { shouldSliceFlipWallPhoto } from "./flipWallPhotoSlice";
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
    // base_5 sits under the far hutch, so it matches base_1 (Tom's rule).
    expect(widths).toEqual([30, 24, 24, 42, 30]);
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

/** Third live run of project 60014: counts right, far hutch and base too narrow. */
describe("matched hutch pair (Tom's rule)", () => {
  const panel = (kind: "door" | "drawer_front", widthIn: number) =>
    ({ uid: `${kind}${Math.random()}`, kind, label: kind, widthIn, heightIn: 10, confidence: 0.9, source: "ai", needsInput: false, needsInputReason: null, tapeConfirmed: false });
  const item = (kind: string, label: string, leftIn: number, widthIn: number, photoH: number, doors: number, drawers: number, extra = {}) => {
    const upper = kind === "wall_cabinet";
    const heightIn = upper ? 42 : 34.5;
    const bottomIn = upper ? 36 : 0;
    return {
      kind, label, leftIn, widthIn, heightIn, bottomIn,
      aiLeftIn: leftIn, aiWidthIn: widthIn, aiHeightIn: heightIn, aiBottomIn: bottomIn,
      confidence: 0.95, needsInput: false, needsInputReason: null, tapeConfirmed: false, source: "ai", notes: null,
      bbox: [0, 0, 0.1, photoH],
      fronts: [...Array(doors)].map(() => panel("door", widthIn / 2)).concat([...Array(drawers)].map(() => panel("drawer_front", widthIn / 2))),
      ...extra,
    } as unknown as FlipPreparedItem;
  };
  const wall = (over: Record<string, object> = {}) => [
    item("wall_cabinet", "hutch left", 2, 36, 0.4, 2, 0, over.left),
    item("base_cabinet", "b1", 2, 36, 0.3, 2, 1),
    item("base_cabinet", "b2", 38, 42, 0.29, 2, 2),
    item("base_cabinet", "b3", 80, 38.9, 0.28, 2, 2),
    item("wall_cabinet", "hutch right", 114, 33, 0.35, 2, 0, over.right),
    item("base_cabinet", "b4", 119, 24, 0.27, 0, 3),
  ];
  const run = (items: FlipPreparedItem[], wallLengthIn = 161.5, tapeConfirmed = false) =>
    calibrateFlipKitchenDetection({ items, wallLengthIn, wallHeightIn: 96, tapeConfirmed });
  const widths = (result: ReturnType<typeof run>) =>
    Object.fromEntries(result.items.map((entry) => [entry.label, entry.widthIn]));

  it("makes both hutches and the bases under them the same width", () => {
    const result = run(wall());
    expect(widths(result)).toEqual({ "hutch left": 36, b1: 36, b2: 42, b3: 42, "hutch right": 36, b4: 36 });
    const by = (label: string) => result.items.find((entry) => entry.label === label)!;
    expect(by("hutch right").leftIn).toBeCloseTo(by("b4").leftIn!, 3);
    expect(by("hutch right").heightIn).toBe(by("hutch left").heightIn);
    const row = ["b1", "b2", "b3", "b4"].map(by);
    row.slice(1).forEach((entry, index) => expect(entry.leftIn!).toBeCloseTo(row[index]!.leftIn! + row[index]!.widthIn!, 3));
    expect(row[3]!.leftIn! + row[3]!.widthIn!).toBeLessThanOrEqual(result.wallLengthIn);
  });
  it("trusts a tape-confirmed hutch over the nearer one", () => {
    expect(widths(run(wall({ right: { widthIn: 33, tapeConfirmed: true } })))["hutch left"]).toBe(33);
  });
  it("never pushes the run past a taped wall", () => {
    const result = run(wall(), 145, true);
    for (const entry of result.items) expect(entry.leftIn! + entry.widthIn!).toBeLessThanOrEqual(145.001);
  });
  it("leaves ordinary kitchens and mismatched uppers alone", () => {
    const withRange = [...wall().filter((entry) => entry.label !== "b2"), item("range", "Range", 38, 30, 0.3, 0, 0)];
    expect(run(withRange).notes.join(" ")).not.toMatch(/Matching hutches/);
    const oneDoor = wall();
    oneDoor[4]!.fronts.pop();
    expect(run(oneDoor).notes.join(" ")).not.toMatch(/Matching hutches/);
  });
});

describe("matching cabinets as a ruler", () => {
  // Box edges the AI drew on the live photo (screen pixels).
  const live = [[100, 259], [261, 370], [477, 669], [671, 784]] as const;
  const edges = [live[0], [261, 475], live[2], live[3]] as const;
  it("finds both ends equal on the live photo even though one looks 30% narrower", () => {
    const ratio = flipEndToMiddleRatio(edges);
    expect(ratio).toBeGreaterThan(0.62);
    expect(ratio).toBeLessThan(0.7);
  });
  it("recovers a known layout from any camera angle", () => {
    for (const tilt of [-0.004, -0.001, 0, 0.001, 0.004]) {
      const x = (inches: number) => (5 * inches) / (1 + tilt * inches);
      const real = [[0, 27], [27, 69], [69, 111], [111, 138]] as const;
      expect(flipEndToMiddleRatio(real.map(([a, b]) => [x(a), x(b)] as const))).toBeCloseTo(27 / 42, 3);
    }
  });
  it("gives no answer when the ends really differ or there is no matching pair", () => {
    expect(flipEndToMiddleRatio([[0, 36], [36, 78], [78, 120], [120, 138]])).toBeNull();
    expect(flipEndToMiddleRatio([[0, 27], [27, 69], [69, 96]])).toBeNull();
  });
});

it("never slides the far hutch across open wall to the near one", () => {
  const oneDoorRight = allThirty.map((row) => ({ ...row }));
  const result = detect(oneDoorRight, { bottom: 36, height: 47 });
  const right = result.items.find((entry) => entry.label === "hutch_right")!;
  const lastBase = result.items.find((entry) => entry.label === "base_5")!;
  expect(right.leftIn!).toBeGreaterThan(90);
  expect(right.leftIn! + right.widthIn!).toBeCloseTo(lastBase.leftIn! + lastBase.widthIn!, 0);
});

/** Fourth live run of project 60014: one two-door cabinet came back as two. */
describe("split cabinet and small-photo slicing", () => {
  const PX = 780;
  const box = (left: number, right: number, height: number) => [left / PX, 0.5, (right - left) / PX, height];
  const make = (label: string, leftIn: number, widthIn: number, bbox: number[], doors: number, drawers: number, upper = false) =>
    ({
      kind: upper ? "wall_cabinet" : "base_cabinet", label, leftIn, widthIn,
      heightIn: upper ? 48 : 34.5, bottomIn: upper ? 36 : 0,
      aiLeftIn: leftIn, aiWidthIn: widthIn, aiHeightIn: upper ? 48 : 34.5, aiBottomIn: upper ? 36 : 0,
      confidence: 0.95, needsInput: false, needsInputReason: null, tapeConfirmed: false, source: "ai", notes: null, bbox,
      fronts: [
        ...[...Array(doors)].map((_, i) => ({ uid: `${label}d${i}`, kind: "door", label: "door", widthIn: widthIn / doors, heightIn: 20, confidence: 0.9, source: "ai", needsInput: false, needsInputReason: null, tapeConfirmed: false })),
        ...[...Array(drawers)].map((_, i) => ({ uid: `${label}w${i}`, kind: "drawer_front", label: "drawer", widthIn: widthIn / drawers, heightIn: 6, confidence: 0.9, source: "ai", needsInput: false, needsInputReason: null, tapeConfirmed: false })),
      ],
    }) as unknown as FlipPreparedItem;
  const live = () => [
    make("hutch-left", 15, 35.5, box(100, 256, 0.32), 2, 0, true),
    make("left", 15, 35.5, box(100, 259, 0.25), 2, 1),
    make("half 1", 51, 30.1, box(276, 374, 0.23), 2, 1),
    make("half 2", 81.1, 30.6, box(376, 475, 0.23), 2, 1),
    make("middle", 111.7, 52.5, box(498, 669, 0.21), 2, 2),
    make("hutch-right", 163, 43.4, box(633, 776, 0.28), 2, 0, true),
    make("right", 164.2, 33.3, box(670, 778, 0.21), 0, 3),
  ];
  const run = (items: FlipPreparedItem[]) =>
    calibrateFlipKitchenDetection({ items, wallLengthIn: 223.5, wallHeightIn: 96, tapeConfirmed: false });

  it("joins the halves: 4 bases, 10 doors, 8 drawer fronts, matching ends and middles", () => {
    const { items } = run(live());
    const bases = items.filter((item) => item.kind === "base_cabinet").sort((a, b) => a.leftIn! - b.leftIn!);
    const fronts = items.flatMap((item) => item.fronts);
    expect(bases).toHaveLength(4);
    expect(fronts.filter((front) => front.kind === "door")).toHaveLength(10);
    expect(fronts.filter((front) => front.kind === "drawer_front")).toHaveLength(8);
    expect(bases[0]!.widthIn).toBe(bases[3]!.widthIn);
    expect(bases[1]!.widthIn).toBe(bases[2]!.widthIn);
    expect(bases[1]!.widthIn!).toBeGreaterThan(bases[0]!.widthIn!);
  });
  it("does not join two real cabinets when that would not balance the run", () => {
    const uneven = live();
    uneven[6]!.bbox = [670 / PX, 0.5, 200 / PX, 0.21];
    expect(run(uneven).items.filter((item) => item.kind === "base_cabinet")).toHaveLength(5);
  });
  it("reads a small photo whole on every run but still slices big ones", () => {
    expect(shouldSliceFlipWallPhoto({ width: 450, height: 450, wallLengthIn: 161 })).toBe(false);
    expect(shouldSliceFlipWallPhoto({ width: 450, height: 450, wallLengthIn: null })).toBe(false);
    expect(shouldSliceFlipWallPhoto({ width: 2048, height: 1536, wallLengthIn: 161 })).toBe(true);
    expect(shouldSliceFlipWallPhoto({ width: 800, height: 300, wallLengthIn: null })).toBe(true);
  });
});
