import { describe, expect, it } from "vitest";
import { resolveFlipDesignerRoom } from "../../shared/flipMyKitchen";
import { buildFlipDesignerLayout } from "./designerLayout";

const cab = (id: number, leftIn: number) => ({
  id, kind: "base_cabinet", label: `c${id}`, leftIn, widthIn: 30, heightIn: 34.5, bottomIn: 0,
});
type Wall = { id: number; kind: string; label: string; lengthIn: number; photoCount: number; items: ReturnType<typeof cab>[] };
const wall = (id: number, kind: string, lengthIn: number): Wall => ({
  id, kind, label: kind === "other" ? `Wall ${id}` : kind, lengthIn, photoCount: 1,
  items: [cab(id * 10, 0), cab(id * 10 + 1, lengthIn - 30)],
});
function build(walls: Wall[]) {
  const room = resolveFlipDesignerRoom(walls);
  if (!room.ok) throw new Error(room.message);
  return { room, layout: buildFlipDesignerLayout({ width: room.width, depth: room.depth, isAda: false, flipIntake: {} as never, walls }) };
}

describe("Flip kitchens whose facing walls differ in length", () => {
  it.each([
    ["left longer", [wall(1, "back", 144), wall(2, "left", 120), wall(3, "right", 96)]],
    ["right longer", [wall(1, "back", 144), wall(2, "left", 96), wall(3, "right", 120)]],
    ["front longer", [wall(1, "back", 120), wall(2, "left", 96), wall(3, "front", 144)]],
    ["neutral, third shorter", [wall(1, "other", 144), wall(2, "other", 120), wall(3, "other", 96)]],
    ["neutral, third longer", [wall(1, "other", 96), wall(2, "other", 120), wall(3, "other", 144)]],
    ["neutral, fourth longer", [wall(1, "other", 144), wall(2, "other", 96), wall(3, "other", 144), wall(4, "other", 120)]],
  ])("keeps every cabinet, without overlaps: %s", (_name, walls) => {
    const { layout } = build(walls);
    expect(layout.placedCabinets).toHaveLength(walls.length * 2);
    for (const a of layout.placedCabinets) {
      for (const b of layout.placedCabinets) {
        if (a === b || a.wallId !== b.wallId) continue;
        expect(Math.abs(a.wallOffset - b.wallOffset)).toBeGreaterThanOrEqual(30);
      }
    }
  });

  it("keeps a short left wall against the back corner", () => {
    const { layout } = build([wall(1, "back", 144), wall(2, "left", 96), wall(3, "right", 120)]);
    expect(layout.placedCabinets.filter((c) => c.wallId === "left").map((c) => c.wallOffset).sort((a, b) => a - b)).toEqual([0, 66]);
  });
});
