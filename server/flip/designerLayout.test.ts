import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FLIP_DEFAULT_INTAKE } from "../../shared/flipIntake";
import {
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

  it("openDesigner writes detected cabinets into kitchen_designs instead of an empty shell", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("buildFlipDesignerLayout");
    expect(source).toContain("placedCabinets,");
    expect(source).not.toContain("placedCabinets: []");
    expect(source).toContain("flipDesignerLayoutNeedsRefresh");
    expect(source).toContain(".update(kitchenDesigns)");
  });
});
