import { describe, expect, it } from "vitest";
import { flipReturnWallsForShape, flipShapePrompt, flipWallsBeyondShape, toFlipKitchenShape } from "../../shared/flipShapeWalls";
import { pickFlipReturnWallSlot } from "../../shared/flipWallGraph";

const base = { kind: "base_cabinet" };
const upper = { kind: "wall_cabinet" };
const wall = (id: number, kind: string, label: string, hasPhoto: boolean, items: { kind: string }[]) => ({ id, kind, label, hasPhoto, items });

describe("the picked kitchen shape limits the walls", () => {
  it("understands the website's short names", () => {
    expect(["l", "l_shape", "u", "u_shape", "galley", "one_wall", "nope", null].map(toFlipKitchenShape)).toEqual([
      "l_shape", "l_shape", "u_shape", "u_shape", "galley", "one_wall", null, null,
    ]);
  });
  it("keeps one return wall for an L, the one with the real cabinets", () => {
    const left = { side: "left", items: [upper] };
    const right = { side: "right", items: [base, base, upper] };
    expect(flipReturnWallsForShape([left, right], "l_shape")).toEqual([right]);
    expect(flipReturnWallsForShape([left, right], "u_shape")).toEqual([left, right]);
    expect(flipReturnWallsForShape([left, right], "one_wall")).toEqual([]);
    expect(flipReturnWallsForShape([left, right], "galley")).toEqual([]);
    expect(flipReturnWallsForShape([left, right], null)).toEqual([left, right]);
  });
  it("adds nothing when the second wall of the L has its own photo", () => {
    expect(flipReturnWallsForShape([{ items: [base] }], "l_shape", 1)).toEqual([]);
  });
  it("leaves out a third wall already saved on an L, but never an island", () => {
    const walls = [
      wall(1, "back", "Back Wall", true, [base, base]),
      wall(2, "right", "Right Wall", false, [base, base]),
      wall(3, "left", "Left Wall", false, [upper]),
      wall(4, "island", "Island", true, [base]),
    ];
    expect([...flipWallsBeyondShape(walls, "l_shape")]).toEqual([3]);
    expect(flipWallsBeyondShape(walls, "u_shape").size).toBe(0);
    expect(flipWallsBeyondShape(walls, null).size).toBe(0);
  });
  it("uses the L's one other wall even when the corner is on the other side", () => {
    const walls = [
      { id: 1, kind: "back", label: "Back Wall" },
      { id: 2, kind: "right", label: "Right Wall" },
      { id: 3, kind: "other", label: "Wall 3" },
    ];
    const picked = pickFlipReturnWallSlot({ walls, occupiedWallIds: new Set([1]), primaryWallId: 1, side: "left", label: "Left Wall", kitchenShape: "l_shape" });
    expect(picked).toMatchObject({ wall: { id: 2 }, kind: "left" });
    expect(pickFlipReturnWallSlot({ walls, occupiedWallIds: new Set([1, 2]), primaryWallId: 1, side: "left", label: "Left Wall", kitchenShape: "l_shape" })).toBeNull();
  });
  it("tells the AI two walls and a corner cabinet", () => {
    expect(flipShapePrompt("l_shape")).toMatch(/exactly two walls.*never three/);
    expect(flipShapePrompt("l_shape")).toMatch(/Easy Reach/);
    expect(flipShapePrompt(null)).toBeNull();
  });
});
