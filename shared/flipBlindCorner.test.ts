import { describe, expect, it } from "vitest";
import {
  applyFlipCornerBaseDeductionRules,
  classifyFlipCornerBase,
  deduceBlindCornerFromApplianceDistance,
  deduceCornerBaseWidthFromUppers,
  enforceGeometricBlindCornerRule,
  findFlipCornerBaseCabinet,
  isFlipBlindCornerItem,
  nearestFlipApplianceDistanceFromCornerIn,
} from "./flipBlindCorner";
import { stitchFlipWallLayout } from "./flipLayoutStitch";
import type { FlipQuoteWall } from "./flipQuote";

function item(
  label: string,
  kind: string,
  leftIn: number,
  widthIn: number,
): FlipQuoteWall["items"][number] {
  return {
    id: Math.round(leftIn * 10 + widthIn),
    kind,
    label,
    leftIn,
    widthIn,
    heightIn: kind === "wall_cabinet" ? 30 : 34.5,
    bottomIn: kind === "wall_cabinet" ? 54 : 0,
    needsInput: false,
    needsInputReason: null,
  };
}

function wall(
  id: number,
  kind: string,
  label: string,
  items: FlipQuoteWall["items"],
  lengthIn = 144,
): FlipQuoteWall {
  return {
    id,
    label,
    kind,
    lengthIn,
    sortOrder: id,
    ceilingHeightIn: 96,
    items,
  };
}

describe("Flip geometric Blind-Corner deduction helper", () => {
  it("deduces a Blind Corner when the nearest appliance is 27 in from the corner", () => {
    expect(deduceBlindCornerFromApplianceDistance(27)).toBe(true);
    expect(deduceBlindCornerFromApplianceDistance(30)).toBe(true);
    expect(deduceBlindCornerFromApplianceDistance(32.9)).toBe(true);
    expect(deduceBlindCornerFromApplianceDistance(33)).toBe(false);
    expect(deduceBlindCornerFromApplianceDistance(36)).toBe(false);
    expect(deduceBlindCornerFromApplianceDistance(null)).toBe(false);
  });

  it("corrects a vision Easy Reach / Lazy Susan when an appliance is 27 in from the 90° corner", () => {
    const primary = [
      item("Easy Reach ER36", "base_cabinet", 0, 36),
      item("B24", "base_cabinet", 36, 24),
    ];
    const ret = [item("DW 24", "dishwasher", 27, 24), item("B30", "base_cabinet", 51, 30)];
    expect(
      nearestFlipApplianceDistanceFromCornerIn({
        items: ret,
        lengthIn: 144,
        cornerEnd: "left",
      }),
    ).toBe(27);

    enforceGeometricBlindCornerRule({
      wall: { items: primary, lengthIn: 144, cornerEnd: "left" },
      otherWall: { items: ret, lengthIn: 144, cornerEnd: "left" },
    });

    expect(classifyFlipCornerBase(primary[0]!)).toBe("blind_corner");
    expect(isFlipBlindCornerItem(primary[0]!)).toBe(true);
    expect(primary[0]!.label).toMatch(/BBC|blind[_ -]?corner/i);
    expect(primary[0]!.kind).toBe("base_cabinet");
  });

  it("promotes a vision-mislabeled plain B33 / base at the corner when an appliance is 27 in away", () => {
    const primary = [item("B33", "base_cabinet", 0, 33), item("B24", "base_cabinet", 33, 24)];
    const ret = [item("Range 30", "range", 27, 30)];
    enforceGeometricBlindCornerRule({
      wall: { items: primary, lengthIn: 144, cornerEnd: "left" },
      otherWall: { items: ret, lengthIn: 144, cornerEnd: "left" },
    });
    expect(classifyFlipCornerBase(primary[0]!)).toBe("blind_corner");
    expect(primary[0]!.label).toMatch(/^BBC/);
  });

  it("forces Blind Corner when the appliance is 30 in from the corner", () => {
    const primary = [item("Lazy Susan LS36", "base_cabinet", 0, 36)];
    const ret = [item("Fridge 36", "refrigerator", 30, 36)];
    enforceGeometricBlindCornerRule({
      wall: { items: primary, lengthIn: 144, cornerEnd: "left" },
      otherWall: { items: ret, lengthIn: 144, cornerEnd: "left" },
    });
    expect(primary[0]!.label).toMatch(/^BBC/);
    expect(classifyFlipCornerBase(primary[0]!)).toBe("blind_corner");
  });

  it("preserves Easy Reach / Lazy Susan when the nearest appliance is 36 in or 42 in away", () => {
    const easyReach = [item("ERB36", "base_cabinet", 0, 36), item("DW 24", "dishwasher", 36, 24)];
    enforceGeometricBlindCornerRule({
      wall: { items: easyReach, lengthIn: 144, cornerEnd: "left" },
    });
    expect(easyReach[0]!.label).toBe("ERB36");
    expect(classifyFlipCornerBase(easyReach[0]!)).toBe("easy_reach");

    const lazySusan = [item("LS36", "base_cabinet", 0, 36)];
    const ret = [item("DW 24", "dishwasher", 42, 24)];
    enforceGeometricBlindCornerRule({
      wall: { items: lazySusan, lengthIn: 144, cornerEnd: "left" },
      otherWall: { items: ret, lengthIn: 144, cornerEnd: "left" },
    });
    expect(lazySusan[0]!.label).toBe("LS36");
    expect(classifyFlipCornerBase(lazySusan[0]!)).toBe("lazy_susan");
  });

  it("finds a right-end corner cabinet and measures appliance distance from that end", () => {
    const items = [
      item("B24", "base_cabinet", 0, 24),
      item("DW 24", "dishwasher", 81, 24),
      item("B36", "base_cabinet", 108, 36),
    ];
    expect(
      nearestFlipApplianceDistanceFromCornerIn({
        items,
        lengthIn: 144,
        cornerEnd: "right",
      }),
    ).toBe(39);
    expect(findFlipCornerBaseCabinet(items, 144, "right")?.label).toBe("B36");
  });
});

describe("Flip multi-wall 90° Blind-Corner stitching", () => {
  it("stitches an L-shape as Blind Corner when a mislabeled B36 sits at the joint and an appliance is 27 in away", () => {
    const walls = [
      wall(1, "back", "Back Wall", [
        item("B30", "base_cabinet", 0, 30),
        item("B36", "base_cabinet", 108, 36),
      ]),
      wall(2, "right", "Right Wall", [
        item("B36", "base_cabinet", 0, 36),
        item("DW 24", "dishwasher", 27, 24),
        item("B24", "base_cabinet", 51, 24),
      ]),
    ];
    const stitched = stitchFlipWallLayout(walls, { kitchenShape: "l_shape" });
    expect(stitched.corners).toHaveLength(1);
    expect(stitched.corners[0]?.sharedItems).toHaveLength(1);
    const keep = stitched.corners[0]!.sharedItems[0]!.keepItem;
    expect(classifyFlipCornerBase(keep)).toBe("blind_corner");
    expect(keep.label).toMatch(/^BBC/);
    expect(stitched.walls.flatMap((entry) => entry.items).filter((entry) => /^BBC/.test(entry.label))).toHaveLength(
      1,
    );
    expect(stitched.walls.find((entry) => entry.id === 2)?.items.map((entry) => entry.label)).toEqual([
      "DW 24",
      "B24",
    ]);
  });

  it("stitches a U-shape as Blind Corner at each 90° joint with a mislabeled corner base and appliance < 33 in", () => {
    const walls = [
      wall(1, "back", "Back Wall", [
        item("B33", "base_cabinet", 0, 33),
        item("B24", "base_cabinet", 33, 24),
        item("B36", "base_cabinet", 108, 36),
      ]),
      wall(2, "left", "Left Wall", [
        item("B24", "base_cabinet", 0, 24),
        item("B30", "base_cabinet", 24, 30),
        item("Range 30", "range", 87, 30),
        item("B33", "base_cabinet", 111, 33),
      ]),
      wall(3, "right", "Right Wall", [
        item("B36", "base_cabinet", 0, 36),
        item("DW 24", "dishwasher", 27, 24),
        item("B30", "base_cabinet", 51, 30),
      ]),
    ];
    const stitched = stitchFlipWallLayout(walls, { kitchenShape: "u_shape" });
    expect(stitched.corners).toHaveLength(2);
    for (const corner of stitched.corners) {
      expect(corner.sharedItems.length).toBeGreaterThan(0);
      expect(classifyFlipCornerBase(corner.sharedItems[0]!.keepItem)).toBe("blind_corner");
      expect(corner.sharedItems[0]!.keepItem.label).toMatch(/^BBC/);
    }
    const remainingCornerLabels = stitched.walls.flatMap((entry) =>
      entry.items.filter((entry) => /^BBC/.test(entry.label)).map((entry) => entry.label),
    );
    expect(remainingCornerLabels).toHaveLength(2);
  });

  it("keeps a valid 36 in Lazy Susan when the L-corner appliance is 36 in from the joint", () => {
    const walls = [
      wall(1, "back", "Back Wall", [
        item("B30", "base_cabinet", 0, 30),
        item("LS36", "base_cabinet", 108, 36),
      ]),
      wall(2, "right", "Right Wall", [
        item("LS36", "base_cabinet", 0, 36),
        item("DW 24", "dishwasher", 36, 24),
      ]),
    ];
    const stitched = stitchFlipWallLayout(walls, { kitchenShape: "l_shape" });
    expect(stitched.corners[0]?.sharedItems[0]?.keepItem.label).toBe("LS36");
    expect(classifyFlipCornerBase(stitched.corners[0]!.sharedItems[0]!.keepItem)).toBe("lazy_susan");
  });
});

describe("Tom corner-base deduction rules", () => {
  it("defaults an uncertain 90° corner base to 36 in ERB36 when no appliance is closer than 33 in", () => {
    const items = [item("B30", "base_cabinet", 0, 30), item("B24", "base_cabinet", 30, 24)];
    applyFlipCornerBaseDeductionRules({
      wall: { items, lengthIn: 144, cornerEnd: "left" },
    });
    expect(items[0]!.widthIn).toBe(36);
    expect(items[0]!.label).toBe("ERB36");
  });

  it("does not override the Blind Corner rule when an appliance is closer than 33 in", () => {
    const items = [item("B30", "base_cabinet", 0, 30), item("DW 24", "dishwasher", 27, 24)];
    enforceGeometricBlindCornerRule({
      wall: { items, lengthIn: 144, cornerEnd: "left" },
    });
    applyFlipCornerBaseDeductionRules({
      wall: { items, lengthIn: 144, cornerEnd: "left" },
    });
    expect(items[0]!.label).toMatch(/^BBC/);
    expect(classifyFlipCornerBase(items[0]!)).toBe("blind_corner");
  });

  it("deduces a 36 in corner base from DCW24 beside W12", () => {
    const items = [
      item("DCW2430", "wall_cabinet", 0, 24),
      item("W1230", "wall_cabinet", 24, 12),
      item("B30", "base_cabinet", 0, 30),
    ];
    expect(deduceCornerBaseWidthFromUppers(items, 144, "left")).toBe(36);
    applyFlipCornerBaseDeductionRules({
      wall: { items, lengthIn: 144, cornerEnd: "left" },
    });
    expect(items.find((entry) => entry.kind === "base_cabinet")?.widthIn).toBe(36);
    expect(items.find((entry) => entry.kind === "base_cabinet")?.label).toBe("ERB36");
  });

  it("deduces a 33 in corner base from DCW24 beside W9", () => {
    const items = [
      item("DCW2430", "wall_cabinet", 0, 24),
      item("W930", "wall_cabinet", 24, 9),
      item("B30", "base_cabinet", 0, 30),
    ];
    expect(deduceCornerBaseWidthFromUppers(items, 144, "left")).toBe(33);
    applyFlipCornerBaseDeductionRules({
      wall: { items, lengthIn: 144, cornerEnd: "left" },
    });
    expect(items.find((entry) => entry.kind === "base_cabinet")?.widthIn).toBe(33);
    expect(items.find((entry) => entry.kind === "base_cabinet")?.label).toBe("ERB33");
  });
});
