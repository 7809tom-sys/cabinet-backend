import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FLIP_DEFAULT_INTAKE } from "../../shared/flipIntake";
import {
  assignFlipDesignerWallSides,
  buildFlipDesignerLayout,
  flipDesignerLayoutNeedsRefresh,
} from "./designerLayout";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("Flip designer layout persistence", () => {
  it("converts detected cabinets into DesignTool placedCabinets and openings", () => {
    const layout = buildFlipDesignerLayout({
      width: 140,
      depth: 120,
      ceilingHeightIn: 96,
      isAda: false,
      flipIntake: FLIP_DEFAULT_INTAKE,
      walls: [
        {
          id: 1,
          kind: "back",
          lengthIn: 140,
          items: [
            {
              id: 11,
              kind: "base_cabinet",
              label: "B30",
              leftIn: 0,
              widthIn: 30,
              heightIn: 34.5,
              bottomIn: 0,
            },
            {
              id: 12,
              kind: "wall_cabinet",
              label: "W3030",
              leftIn: 0,
              widthIn: 30,
              heightIn: 30,
              bottomIn: 54,
            },
            {
              id: 13,
              kind: "door_opening",
              label: "Hall door",
              leftIn: 96,
              widthIn: 36,
              heightIn: 80,
              bottomIn: 0,
            },
            {
              id: 14,
              kind: "base_cabinet",
              label: "B24-over-door",
              leftIn: 100,
              widthIn: 24,
              heightIn: 34.5,
              bottomIn: 0,
            },
          ],
        },
      ],
    });

    expect(layout.placedCabinets.length).toBeGreaterThan(0);
    expect(layout.placedCabinets.map((cabinet) => cabinet.masterCode)).toEqual(
      expect.arrayContaining(["B30", "W3030"]),
    );
    expect(layout.placedCabinets.some((cabinet) => cabinet.description === "B24-over-door")).toBe(false);
    const base = layout.placedCabinets.find((cabinet) => cabinet.masterCode === "B30");
    expect(base).toMatchObject({
      uid: "flip-item-11",
      cabinetId: 0,
      placement: "base",
      x: 0,
      y: 0,
      width: 30,
      depth: 24,
      height: 34.5,
      rotation: 0,
      wallId: "top",
      wallOffset: 0,
    });
    const upper = layout.placedCabinets.find((cabinet) => cabinet.masterCode === "W3030");
    expect(upper?.placement).toBe("wall");
    expect(upper?.mountBottom).toBe(54);
    expect(layout.openings).toEqual([
      expect.objectContaining({
        uid: "flip-opening-13",
        kind: "door",
        side: "top",
        offset: 96,
        width: 36,
        height: 80,
        sill: 0,
      }),
    ]);
    expect(layout.roomData.persistedEntities?.openings).toHaveLength(1);
    expect(layout.roomData.width).toBe(140);
    expect(layout.roomData.depth).toBe(120);
  });

  it("uses ADA 32.5 in base height when the Flip intake is ADA", () => {
    const layout = buildFlipDesignerLayout({
      width: 120,
      depth: 96,
      ceilingHeightIn: 96,
      isAda: true,
      flipIntake: { ...FLIP_DEFAULT_INTAKE, isAda: true },
      walls: [
        {
          id: 2,
          kind: "back",
          lengthIn: 120,
          items: [
            {
              id: 21,
              kind: "base_cabinet",
              label: "ADA base",
              leftIn: 12,
              widthIn: 24,
              heightIn: 34.5,
              bottomIn: 0,
            },
          ],
        },
      ],
    });
    expect(layout.placedCabinets[0]?.height).toBe(32.5);
  });

  it("refreshes an empty saved Flip design when detections are present", () => {
    expect(
      flipDesignerLayoutNeedsRefresh({
        existingPlacedCabinets: [],
        existingRoomData: { width: 140, depth: 120 },
        nextDetectionKey: "1:back:140:11:base_cabinet:0:30:34.5:0",
      }),
    ).toBe(true);
  });

  it("maps a Blind Corner label onto a BBC master code for the 3D designer", () => {
    const layout = buildFlipDesignerLayout({
      width: 144,
      depth: 144,
      ceilingHeightIn: 96,
      isAda: false,
      flipIntake: FLIP_DEFAULT_INTAKE,
      kitchenShape: "l_shape",
      walls: [
        {
          id: 1,
          kind: "back",
          label: "Back Wall",
          lengthIn: 144,
          items: [
            {
              id: 11,
              kind: "base_cabinet",
              label: "B36",
              leftIn: 108,
              widthIn: 36,
              heightIn: 34.5,
              bottomIn: 0,
            },
          ],
        },
        {
          id: 2,
          kind: "right",
          label: "Right Wall",
          lengthIn: 144,
          items: [
            {
              id: 21,
              kind: "base_cabinet",
              label: "B36",
              leftIn: 0,
              widthIn: 36,
              heightIn: 34.5,
              bottomIn: 0,
            },
            {
              id: 22,
              kind: "dishwasher",
              label: "DW 24",
              leftIn: 27,
              widthIn: 24,
              heightIn: 34.5,
              bottomIn: 0,
            },
          ],
        },
      ],
    });
    expect(layout.placedCabinets.some((cabinet) => cabinet.masterCode === "BBC36")).toBe(true);
    expect(layout.placedCabinets.some((cabinet) => /^BBC/i.test(cabinet.description))).toBe(true);
  });

  it("places a 144 in neutral Wall 1 with bases, dishwasher, sink base, uppers, and a window", () => {
    const layout = buildFlipDesignerLayout({
      width: 144,
      depth: 120,
      ceilingHeightIn: 96,
      isAda: false,
      flipIntake: FLIP_DEFAULT_INTAKE,
      kitchenShape: "one_wall",
      walls: [
        {
          id: 1,
          kind: "other",
          label: "Wall 1",
          lengthIn: 144,
          items: [
            {
              id: 11,
              kind: "base_cabinet",
              label: "B30",
              leftIn: 0,
              widthIn: 30,
              heightIn: 34.5,
              bottomIn: 0,
            },
            {
              id: 12,
              kind: "dishwasher",
              label: "DW 24",
              leftIn: 30,
              widthIn: 24,
              heightIn: 34.5,
              bottomIn: 0,
            },
            {
              id: 13,
              kind: "base_cabinet",
              label: "Sink base SB36",
              leftIn: 54,
              widthIn: 36,
              heightIn: 34.5,
              bottomIn: 0,
            },
            {
              id: 14,
              kind: "wall_cabinet",
              label: "W3030",
              leftIn: 0,
              widthIn: 30,
              heightIn: 30,
              bottomIn: 54,
            },
            {
              id: 15,
              kind: "wall_cabinet",
              label: "W3630",
              leftIn: 54,
              widthIn: 36,
              heightIn: 30,
              bottomIn: 54,
            },
            {
              id: 16,
              kind: "window",
              label: "Window",
              leftIn: 96,
              widthIn: 36,
              heightIn: 36,
              bottomIn: 42,
            },
          ],
        },
      ],
    });

    expect(layout.placedCabinets.length).toBeGreaterThan(0);
    expect(layout.placedCabinets.map((cabinet) => cabinet.masterCode)).toEqual(
      expect.arrayContaining(["B30", "DW-24", "B36", "W3030", "W3630"]),
    );
    expect(layout.placedCabinets.every((cabinet) => cabinet.wallId === "top")).toBe(true);
    expect(layout.placedCabinets.find((cabinet) => cabinet.description === "Sink base SB36")).toMatchObject({
      wallId: "top",
      wallOffset: 54,
      width: 36,
    });
    expect(layout.openings).toEqual([
      expect.objectContaining({
        uid: "flip-opening-16",
        kind: "window",
        side: "top",
        offset: 96,
        width: 36,
        height: 36,
        sill: 42,
      }),
    ]);
    expect(layout.roomData.persistedEntities?.openings).toHaveLength(1);
  });

  it("maps later neutral walls along L-shape joints without colliding with Wall 1 on back", () => {
    const layout = buildFlipDesignerLayout({
      width: 144,
      depth: 120,
      ceilingHeightIn: 96,
      isAda: false,
      flipIntake: FLIP_DEFAULT_INTAKE,
      kitchenShape: "l_shape",
      wallConnections: [{ fromWallId: 1, fromEnd: "left", toWallId: 2, toEnd: "right", angleDeg: 90 }],
      walls: [
        {
          id: 1,
          kind: "other",
          label: "Wall 1",
          lengthIn: 144,
          items: [
            {
              id: 11,
              kind: "base_cabinet",
              label: "B24",
              leftIn: 0,
              widthIn: 24,
              heightIn: 34.5,
              bottomIn: 0,
            },
          ],
        },
        {
          id: 2,
          kind: "other",
          label: "Wall 2",
          lengthIn: 120,
          items: [
            {
              id: 21,
              kind: "base_cabinet",
              label: "B18",
              leftIn: 12,
              widthIn: 18,
              heightIn: 34.5,
              bottomIn: 0,
            },
            {
              id: 22,
              kind: "window",
              label: "Side window",
              leftIn: 48,
              widthIn: 30,
              heightIn: 36,
              bottomIn: 40,
            },
          ],
        },
      ],
    });

    expect(layout.placedCabinets.find((cabinet) => cabinet.uid === "flip-item-11")?.wallId).toBe("top");
    expect(layout.placedCabinets.find((cabinet) => cabinet.uid === "flip-item-21")?.wallId).toBe("left");
    expect(layout.openings).toEqual([
      expect.objectContaining({ uid: "flip-opening-22", kind: "window", side: "left" }),
    ]);
  });

  it("keeps explicit back/right/front/left walls on their historical Designer sides", () => {
    const sides = assignFlipDesignerWallSides({
      room: { width: 144, depth: 120 },
      walls: [
        { id: 1, kind: "back", label: "Back Wall", lengthIn: 144 },
        { id: 2, kind: "right", label: "Right Wall", lengthIn: 120 },
        { id: 3, kind: "front", label: "Front Wall", lengthIn: 144 },
        { id: 4, kind: "left", label: "Left Wall", lengthIn: 120 },
      ],
    });
    expect(Object.fromEntries(sides)).toEqual({ 1: "top", 2: "right", 3: "bottom", 4: "left" });

    const layout = buildFlipDesignerLayout({
      width: 144,
      depth: 120,
      ceilingHeightIn: 96,
      isAda: false,
      flipIntake: FLIP_DEFAULT_INTAKE,
      walls: [
        {
          id: 1,
          kind: "back",
          label: "Back Wall",
          lengthIn: 144,
          items: [
            {
              id: 11,
              kind: "base_cabinet",
              label: "B30",
              leftIn: 0,
              widthIn: 30,
              heightIn: 34.5,
              bottomIn: 0,
            },
          ],
        },
        {
          id: 2,
          kind: "right",
          label: "Right Wall",
          lengthIn: 120,
          items: [
            {
              id: 21,
              kind: "base_cabinet",
              label: "B24",
              leftIn: 0,
              widthIn: 24,
              heightIn: 34.5,
              bottomIn: 0,
            },
          ],
        },
      ],
    });
    expect(layout.placedCabinets.find((cabinet) => cabinet.uid === "flip-item-11")?.wallId).toBe("top");
    expect(layout.placedCabinets.find((cabinet) => cabinet.uid === "flip-item-21")?.wallId).toBe("right");
  });

  it("assigns a leftover neutral wall to an unused side beside an explicit back wall", () => {
    const sides = assignFlipDesignerWallSides({
      room: { width: 144, depth: 120 },
      kitchenShape: "l_shape",
      walls: [
        { id: 1, kind: "back", label: "Back Wall", lengthIn: 144 },
        { id: 2, kind: "other", label: "Wall 2", lengthIn: 120 },
      ],
    });
    expect(sides.get(1)).toBe("top");
    expect(sides.get(2)).toBe("right");
  });

  it("refreshes an empty saved design from a neutral-wall Flip project", () => {
    const layout = buildFlipDesignerLayout({
      width: 144,
      depth: 120,
      ceilingHeightIn: 96,
      isAda: false,
      flipIntake: FLIP_DEFAULT_INTAKE,
      walls: [
        {
          id: 1,
          kind: "other",
          label: "Wall 1",
          lengthIn: 144,
          items: [
            {
              id: 11,
              kind: "base_cabinet",
              label: "B30",
              leftIn: 0,
              widthIn: 30,
              heightIn: 34.5,
              bottomIn: 0,
            },
          ],
        },
      ],
    });
    expect(layout.placedCabinets.length).toBeGreaterThan(0);
    expect(
      flipDesignerLayoutNeedsRefresh({
        existingPlacedCabinets: [],
        existingRoomData: { width: 144, depth: 120, persistedEntities: { openings: [] } },
        nextDetectionKey: layout.detectionKey,
      }),
    ).toBe(true);
  });

  it("openDesigner writes detected cabinets into kitchen_designs instead of an empty shell", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("buildFlipDesignerLayout");
    expect(source).toContain("placedCabinets,");
    expect(source).not.toContain("placedCabinets: []");
    expect(source).toContain("flipDesignerLayoutNeedsRefresh");
    expect(source).toContain(".update(kitchenDesigns)");
  });
});
