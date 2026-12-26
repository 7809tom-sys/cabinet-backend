import { describe, expect, it } from "vitest";
import { inferFlipKitchenShape, pickFlipReturnWallSlot, resolveFlipWallGraph } from "./flipWallGraph";

const neutral = () => [1, 2, 3, 4].map((id) => ({ id, kind: "other", label: `Wall ${id}` }));
const pick = (walls: ReturnType<typeof neutral>, side: "left" | "right", used: number[] = []) =>
  pickFlipReturnWallSlot({ walls, occupiedWallIds: new Set([1, ...used]), primaryWallId: 1, side, label: `${side} return wall` });

describe("second wall read from one corner photo", () => {
  it.each(["left", "right"] as const)("is kept on a new project and turns %s", (side) => {
    const walls = neutral();
    const result = pick(walls, side)!;
    expect(result).toMatchObject({ wall: { id: 2 }, kind: side, primaryKind: "back" });
    walls[0]!.kind = "back";
    walls[1]!.kind = side;
    const pair = walls.slice(0, 2).map((wall) => ({ ...wall, lengthIn: 120 }));
    expect(inferFlipKitchenShape(pair)).toBe("l_shape");
    expect(resolveFlipWallGraph({ walls: pair }).wallConnections[0]).toMatchObject({ fromWallId: 1, fromEnd: side, toWallId: 2 });
  });
  it("prefers a wall already named for that side and leaves its role alone", () => {
    const walls = [{ id: 1, kind: "back", label: "Back" }, { id: 2, kind: "other", label: "Wall 2" }, { id: 3, kind: "right", label: "Right" }];
    expect(pick(walls, "right")).toMatchObject({ wall: { id: 3 }, kind: null, primaryKind: null });
  });
  it("never takes a wall that has its own photo", () => {
    expect(pick(neutral(), "right", [2, 3, 4])).toBeNull();
  });
});
