/** The shape the customer picks decides how many walls can have cabinets. An L has two. Never three. */
import { isFlipKitchenShape, type FlipKitchenShape } from "./flipWallGraph";
import { isFlipPerimeterWallKind, resolveFlipWallKind } from "./flipMyKitchen";

const WALL_LIMIT: Partial<Record<FlipKitchenShape, number>> = { one_wall: 1, l_shape: 2, galley: 2, u_shape: 3 };
const SHORT_NAMES: Record<string, FlipKitchenShape> = { l: "l_shape", u: "u_shape" };

/** The website says "l" and "u"; older code dropped them because it expected "l_shape" and "u_shape". */
export function toFlipKitchenShape(value: unknown): FlipKitchenShape | null {
  if (isFlipKitchenShape(value)) return value;
  return typeof value === "string" ? SHORT_NAMES[value] ?? null : null;
}

export const flipShapeWallLimit = (shape: FlipKitchenShape | null | undefined): number => (shape ? WALL_LIMIT[shape] ?? Infinity : Infinity);

const FLOOR = new Set(["base_cabinet", "tall_cabinet", "range", "refrigerator", "dishwasher"]);
const weight = (items: readonly { kind: string }[]) => items.reduce((sum, item) => sum + (FLOOR.has(item.kind) ? 3 : 1), 0);

/** Return walls seen in one photo, at most as many as the shape has room for. The fullest ones stay. */
export function flipReturnWallsForShape<T extends { items: readonly { kind: string }[] }>(walls: readonly T[], shape: FlipKitchenShape | null | undefined, otherWallsWithPhotos = 0): T[] {
  // The two walls of a galley face each other, so neither turns into the other.
  const room = shape === "galley" ? 0 : Math.max(0, flipShapeWallLimit(shape) - 1 - otherWallsWithPhotos);
  if (walls.length <= room) return [...walls];
  const kept = new Set([...walls].sort((a, b) => weight(b.items) - weight(a.items)).slice(0, room));
  return walls.filter((wall) => kept.has(wall));
}

/** Ids of walls whose cabinets must be left out because the shape has no room for them. Islands never count. */
export function flipWallsBeyondShape(
  walls: readonly { id: number; kind: string; label?: string | null; hasPhoto: boolean; items: readonly { kind: string }[] }[],
  shape: FlipKitchenShape | null | undefined,
): Set<number> {
  const limit = flipShapeWallLimit(shape);
  const filled = walls.filter((wall) => {
    const kind = resolveFlipWallKind(wall.kind, wall.label);
    return wall.items.length > 0 && (kind === "other" || isFlipPerimeterWallKind(kind));
  });
  if (filled.length <= limit) return new Set();
  const order = [...filled].sort((a, b) => Number(b.hasPhoto) - Number(a.hasPhoto) || weight(b.items) - weight(a.items));
  return new Set(order.slice(limit).map((wall) => wall.id));
}

/** What the AI is told about the room before it reads the photo. */
export function flipShapePrompt(shape: FlipKitchenShape | null | undefined): string | null {
  switch (shape) {
    case "l_shape":
      return "The customer says this kitchen is L-SHAPED: exactly two walls of cabinets that meet at one inside corner, never three. Return at most ONE adjacent wall, the one whose cabinets meet this wall's run at the corner. A bare wall, a doorway, the side of a refrigerator or the end of the room on the other side is not a cabinet wall. The corner itself always holds a corner cabinet: an Easy Reach or lazy Susan, or a blind corner when an appliance sits too close.";
    case "one_wall":
      return "The customer says this kitchen has cabinets on ONE wall only. Return an empty adjacentWalls array.";
    case "galley":
      return "The customer says this is a GALLEY kitchen: two walls that face each other and never meet. Return an empty adjacentWalls array.";
    case "u_shape":
      return "The customer says this kitchen is U-SHAPED: three walls of cabinets with two inside corners. Each corner always holds a corner cabinet.";
    default:
      return null;
  }
}
