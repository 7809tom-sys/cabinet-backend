import { describe, expect, it } from "vitest";
import { buildFlipDesignerHandoff } from "./flipDesignerHandoff";
import { stitchFlipWallLayout } from "./flipLayoutStitch";
import type { FlipItemKind } from "./flipLayout";
import {
  inferFlipWallConnections,
  resolveFlipWallGraph,
  type FlipWallConnection,
} from "./flipWallGraph";
import type { FlipQuoteWall } from "./flipQuote";

function wall(
  id: number,
  kind: string,
  label: string,
  items: FlipQuoteWall["items"] = [],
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

function cornerItem(
  id: number,
  label: string,
  kind: "base_cabinet" | "wall_cabinet",
  leftIn: number,
  widthIn: number,
): FlipQuoteWall["items"][number] {
  return {
    id,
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

function simpleItem(
  id: number,
  label: string,
  kind: FlipItemKind,
  leftIn: number,
  widthIn: number,
): FlipQuoteWall["items"][number] {
  return {
    id,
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

describe("Flip kitchen shapes and wall joints", () => {
  it("infers an L-shape joint from back and left wall kinds", () => {
    const walls = [wall(1, "back", "Back Wall"), wall(2, "left", "Left Wall")];
    const graph = resolveFlipWallGraph({ kitchenShape: "l_shape", walls });
    expect(graph.kitchenShape).toBe("l_shape");
    expect(graph.wallConnections).toEqual([
      { fromWallId: 1, fromEnd: "left", toWallId: 2, toEnd: "right", angleDeg: 90 },
    ]);
    expect(graph.unconnectedPerimeterWallIds).toEqual([]);
  });

  it("infers U-shape joints from back, left, and right walls", () => {
    const walls = [
      wall(1, "back", "Back Wall"),
      wall(2, "left", "Left Wall"),
      wall(3, "right", "Right Wall"),
    ];
    const graph = resolveFlipWallGraph({ kitchenShape: "u_shape", walls });
    expect(graph.wallConnections).toHaveLength(2);
    expect(graph.wallConnections.map((joint) => [joint.fromWallId, joint.toWallId])).toEqual([
      [1, 2],
      [1, 3],
    ]);
    expect(graph.unconnectedPerimeterWallIds).toEqual([]);
  });

  it("treats a galley as two parallel runs without inventing a corner joint", () => {
    const walls = [wall(1, "back", "Back Wall"), wall(2, "front", "Front Sink Wall")];
    expect(inferFlipWallConnections("galley", walls)).toEqual([]);
    const graph = resolveFlipWallGraph({ kitchenShape: "galley", walls });
    expect(graph.kitchenShape).toBe("galley");
    expect(graph.wallConnections).toEqual([]);
    expect(graph.unconnectedPerimeterWallIds).toEqual([]);
  });

  it("maps a 5-angle continuous kitchen, flags an unconnected 6th perimeter wall, and keeps the island standalone", () => {
    const walls = [
      wall(1, "back", "Back Wall"),
      wall(2, "other", "Angle wall 2"),
      wall(3, "other", "Angle wall 3"),
      wall(4, "other", "Angle wall 4"),
      wall(5, "other", "Angle wall 5"),
      wall(6, "other", "Unconnected wall 6"),
      wall(7, "island", "Island", [cornerItem(70, "B30", "base_cabinet", 12, 30)], 72),
    ];
    const wallConnections: FlipWallConnection[] = [
      { fromWallId: 1, fromEnd: "right", toWallId: 2, toEnd: "left", angleDeg: 90 },
      { fromWallId: 2, fromEnd: "right", toWallId: 3, toEnd: "left", angleDeg: 45 },
      { fromWallId: 3, fromEnd: "right", toWallId: 4, toEnd: "left", angleDeg: 135 },
      { fromWallId: 4, fromEnd: "right", toWallId: 5, toEnd: "left", angleDeg: 90 },
      { fromWallId: 5, fromEnd: "right", toWallId: 1, toEnd: "left", angleDeg: 45 },
    ];
    const graph = resolveFlipWallGraph({
      kitchenShape: "continuous",
      wallConnections,
      walls,
    });
    expect(graph.wallConnections).toHaveLength(5);
    expect(graph.wallConnections.map((joint) => joint.angleDeg)).toEqual([90, 45, 135, 90, 45]);
    expect(graph.unconnectedPerimeterWallIds).toEqual([6]);

    const handoff = buildFlipDesignerHandoff({
      ceilingHeightIn: 96,
      walls,
      kitchenShape: "continuous",
      wallConnections,
    });
    expect(handoff.kitchenShape).toBe("continuous");
    expect(handoff.wallConnections).toHaveLength(5);
    expect(handoff.unconnectedPerimeterWallIds).toEqual([6]);
    expect(handoff.walls.find((entry) => entry.id === 7)?.standalone).toBe(true);
    expect(handoff.stitch.islands).toEqual([
      expect.objectContaining({ wallId: 7, standalone: true }),
    ]);
    expect(handoff.wallConnections.every((joint) => joint.fromWallId !== 7 && joint.toWallId !== 7)).toBe(
      true,
    );
  });
});

describe("Flip multi-wall corner stitching", () => {
  it("stitches Back Wall + Front Sink Wall + Island without joining the island", () => {
    const walls = [
      wall(1, "back", "Back Wall", [cornerItem(11, "B30", "base_cabinet", 0, 30)]),
      wall(2, "front", "Front Sink Wall", [cornerItem(21, "SB36", "base_cabinet", 40, 36)]),
      wall(3, "island", "Island", [cornerItem(31, "B24", "base_cabinet", 0, 24)], 72),
    ];
    const handoff = buildFlipDesignerHandoff({
      ceilingHeightIn: 96,
      walls,
      kitchenShape: "galley",
    });
    expect(handoff.walls.map((entry) => entry.kind)).toEqual(["back", "front", "island"]);
    expect(handoff.walls.find((entry) => entry.id === 3)?.standalone).toBe(true);
    expect(handoff.stitch.corners).toEqual([]);
    expect(handoff.stitch.islands[0]?.wallId).toBe(3);
  });

  it("counts a shared ERB36 / DCW24 corner once on Back Wall + Right Wall", () => {
    const walls = [
      wall(1, "back", "Back Wall", [
        cornerItem(11, "ERB36", "base_cabinet", 108, 36),
        cornerItem(12, "DCW24", "wall_cabinet", 120, 24),
        cornerItem(13, "B30", "base_cabinet", 0, 30),
      ]),
      wall(2, "right", "Right Wall", [
        cornerItem(21, "ERB36", "base_cabinet", 0, 36),
        cornerItem(22, "DCW24", "wall_cabinet", 0, 24),
        cornerItem(23, "B24", "base_cabinet", 36, 24),
      ]),
    ];
    const stitched = stitchFlipWallLayout(walls, { kitchenShape: "l_shape" });
    expect(stitched.corners).toHaveLength(1);
    expect(stitched.corners[0]?.sharedItems.map((item) => item.keepItem.label).sort()).toEqual([
      "DCW24",
      "ERB36",
    ]);
    expect(stitched.corners[0]?.returnDepthIn).toEqual({ base: 24, upper: 12 });
    expect(stitched.walls.find((entry) => entry.id === 2)?.items.map((item) => item.label)).toEqual([
      "B24",
    ]);
    expect(stitched.uniqueCabinetCount).toBe(4);

    const handoff = buildFlipDesignerHandoff({
      ceilingHeightIn: 96,
      walls,
      kitchenShape: "l_shape",
    });
    const labels = handoff.walls.flatMap((entry) => entry.items.map((item) => item.label));
    expect(labels.filter((label) => label === "ERB36")).toHaveLength(1);
    expect(labels.filter((label) => label === "DCW24")).toHaveLength(1);
    expect(handoff.stitch.uniqueCabinetCount).toBe(4);
  });
});

describe("Flip catalog corner-base injection at intersecting walls", () => {
  it("inserts a standard corner base at a free 90° joint and keeps exactly one copy", () => {
    const walls = [
      wall(1, "back", "Back Wall", [simpleItem(11, "B24", "base_cabinet", 0, 24)]),
      wall(2, "right", "Right Wall", [simpleItem(21, "B30", "base_cabinet", 60, 30)]),
    ];
    const stitched = stitchFlipWallLayout(walls, { kitchenShape: "l_shape" });
    expect(stitched.corners).toHaveLength(1);
    expect(stitched.corners[0]?.angleDeg).toBe(90);
    expect(stitched.corners[0]?.sharedItems.map((item) => item.keepItem.label)).toEqual(["ERB36"]);
    const labels = stitched.walls.flatMap((entry) => entry.items.map((item) => item.label));
    expect(labels.filter((label) => label === "ERB36")).toHaveLength(1);
    expect(stitched.walls.find((entry) => entry.id === 1)?.items.map((item) => item.label)).toContain(
      "ERB36",
    );
    expect(stitched.walls.find((entry) => entry.id === 2)?.items.map((item) => item.label)).not.toContain(
      "ERB36",
    );
  });

  it("inserts a Blind Corner when an appliance is 27 in from the 90° joint", () => {
    const walls = [
      wall(1, "back", "Back Wall", []),
      wall(2, "right", "Right Wall", [
        simpleItem(21, "DW 24", "dishwasher", 27, 24),
      ]),
    ];
    const stitched = stitchFlipWallLayout(walls, { kitchenShape: "l_shape" });
    expect(stitched.corners).toHaveLength(1);
    expect(stitched.corners[0]?.sharedItems.map((item) => item.keepItem.label)).toEqual(["BBC36"]);
    expect(
      stitched.walls
        .flatMap((entry) => entry.items)
        .filter((item) => item.label === "BBC36"),
    ).toHaveLength(1);
  });

  it("uses BBC at 45° and ERB at 135° when the mapped wall graph says so", () => {
    const makeWalls = () => [
      wall(1, "back", "Wall 1", []),
      wall(2, "right", "Wall 2", []),
    ];
    const at45 = stitchFlipWallLayout(makeWalls(), {
      kitchenShape: "continuous",
      wallConnections: [{ fromWallId: 1, fromEnd: "right", toWallId: 2, toEnd: "left", angleDeg: 45 }],
    });
    expect(at45.corners[0]?.angleDeg).toBe(45);
    expect(at45.corners[0]?.sharedItems.map((item) => item.keepItem.label)).toEqual(["BBC36"]);

    const at135 = stitchFlipWallLayout(makeWalls(), {
      kitchenShape: "continuous",
      wallConnections: [{ fromWallId: 1, fromEnd: "right", toWallId: 2, toEnd: "left", angleDeg: 135 }],
    });
    expect(at135.corners[0]?.angleDeg).toBe(135);
    expect(at135.corners[0]?.sharedItems.map((item) => item.keepItem.label)).toEqual(["ERB36"]);
  });

  it("does not overlap an existing cabinet at the corner with an injected corner base", () => {
    const walls = [
      wall(1, "back", "Back Wall", [simpleItem(11, "B24", "base_cabinet", 120, 24)]),
      wall(2, "right", "Right Wall", []),
    ];
    const stitched = stitchFlipWallLayout(walls, { kitchenShape: "l_shape" });
    expect(stitched.corners).toEqual([]);
    expect(
      stitched.walls
        .flatMap((entry) => entry.items)
        .some((item) => /^(LS|BBC)/.test(item.label)),
    ).toBe(false);
  });
});
