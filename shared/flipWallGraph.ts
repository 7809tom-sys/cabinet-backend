/**
 * Kitchen shape and wall-to-wall joint graph for Flip My Kitchen.
 *
 * Joints live in project/handoff payloads and existing JSON metadata so the
 * project table needs no new columns.
 */

import {
  isFlipPerimeterWallKind,
  resolveFlipWallKind,
  type FlipWallKind,
} from "./flipMyKitchen";

export const FLIP_KITCHEN_SHAPES = [
  "one_wall",
  "l_shape",
  "u_shape",
  "galley",
  "continuous",
] as const;
export type FlipKitchenShape = (typeof FLIP_KITCHEN_SHAPES)[number];

export const FLIP_WALL_ENDS = ["left", "right"] as const;
export type FlipWallEnd = (typeof FLIP_WALL_ENDS)[number];

export type FlipWallConnection = {
  fromWallId: number;
  fromEnd: FlipWallEnd;
  toWallId: number;
  toEnd: FlipWallEnd;
  angleDeg: number;
};

export type FlipWallGraphWall = {
  id: number;
  kind: string;
  label?: string | null;
  sortOrder?: number;
};

export type FlipWallGraph = {
  kitchenShape: FlipKitchenShape;
  wallConnections: FlipWallConnection[];
  unconnectedPerimeterWallIds: number[];
};

export const FLIP_LAYOUT_NOTE_PREFIX = "__flipLayout:";

export function isFlipKitchenShape(value: unknown): value is FlipKitchenShape {
  return typeof value === "string" && (FLIP_KITCHEN_SHAPES as readonly string[]).includes(value);
}

export function isFlipWallEnd(value: unknown): value is FlipWallEnd {
  return value === "left" || value === "right";
}

function resolvedKind(wall: FlipWallGraphWall): FlipWallKind {
  return resolveFlipWallKind(wall.kind, wall.label);
}

function isJoinablePerimeterWall(wall: FlipWallGraphWall): boolean {
  const kind = resolvedKind(wall);
  return kind !== "island" && kind !== "peninsula";
}

function sortedJoinableWalls(walls: readonly FlipWallGraphWall[]): FlipWallGraphWall[] {
  return [...walls]
    .filter(isJoinablePerimeterWall)
    .sort((a, b) => {
      const order = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      return order !== 0 ? order : a.id - b.id;
    });
}

function findWallByKind(
  walls: readonly FlipWallGraphWall[],
  kind: FlipWallKind,
): FlipWallGraphWall | undefined {
  return walls.find((wall) => resolvedKind(wall) === kind);
}

function joint(
  from: FlipWallGraphWall,
  fromEnd: FlipWallEnd,
  to: FlipWallGraphWall,
  toEnd: FlipWallEnd,
  angleDeg = 90,
): FlipWallConnection {
  return {
    fromWallId: from.id,
    fromEnd,
    toWallId: to.id,
    toEnd,
    angleDeg,
  };
}

export function normalizeFlipWallConnection(value: unknown): FlipWallConnection | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<FlipWallConnection>;
  const fromWallId = Number(row.fromWallId);
  const toWallId = Number(row.toWallId);
  const angleDeg = Number(row.angleDeg);
  if (!Number.isInteger(fromWallId) || fromWallId <= 0) return null;
  if (!Number.isInteger(toWallId) || toWallId <= 0) return null;
  if (fromWallId === toWallId) return null;
  if (!isFlipWallEnd(row.fromEnd) || !isFlipWallEnd(row.toEnd)) return null;
  if (!Number.isFinite(angleDeg) || angleDeg <= 0 || angleDeg >= 360) return null;
  return {
    fromWallId,
    fromEnd: row.fromEnd,
    toWallId,
    toEnd: row.toEnd,
    angleDeg,
  };
}

export function normalizeFlipWallConnections(
  values: readonly unknown[] | null | undefined,
): FlipWallConnection[] {
  const seen = new Set<string>();
  const connections: FlipWallConnection[] = [];
  for (const value of values ?? []) {
    const connection = normalizeFlipWallConnection(value);
    if (!connection) continue;
    const key = [
      Math.min(connection.fromWallId, connection.toWallId),
      Math.max(connection.fromWallId, connection.toWallId),
      connection.fromWallId < connection.toWallId ? connection.fromEnd : connection.toEnd,
      connection.fromWallId < connection.toWallId ? connection.toEnd : connection.fromEnd,
    ].join(":");
    if (seen.has(key)) continue;
    seen.add(key);
    connections.push(connection);
  }
  return connections;
}

/**
 * Infer default joints from wall kinds when the client has not mapped them.
 * Galley runs stay parallel (no corner joint) unless the caller supplies joints.
 */
export function inferFlipWallConnections(
  kitchenShape: FlipKitchenShape,
  walls: readonly FlipWallGraphWall[],
): FlipWallConnection[] {
  const back = findWallByKind(walls, "back");
  const left = findWallByKind(walls, "left");
  const right = findWallByKind(walls, "right");
  const front = findWallByKind(walls, "front");

  if (kitchenShape === "one_wall" || kitchenShape === "galley") {
    return [];
  }

  if (kitchenShape === "l_shape") {
    if (back && left) return [joint(back, "left", left, "right")];
    if (back && right) return [joint(back, "right", right, "left")];
    if (front && left) return [joint(front, "left", left, "left")];
    if (front && right) return [joint(front, "right", right, "right")];
    const joinable = sortedJoinableWalls(walls);
    if (joinable.length >= 2) return [joint(joinable[0]!, "right", joinable[1]!, "left")];
    return [];
  }

  if (kitchenShape === "u_shape") {
    const connections: FlipWallConnection[] = [];
    if (back && left) connections.push(joint(back, "left", left, "right"));
    if (back && right) connections.push(joint(back, "right", right, "left"));
    if (connections.length > 0) return connections;
    const joinable = sortedJoinableWalls(walls);
    if (joinable.length >= 3) {
      return [
        joint(joinable[0]!, "left", joinable[1]!, "right"),
        joint(joinable[0]!, "right", joinable[2]!, "left"),
      ];
    }
    return [];
  }

  const joinable = sortedJoinableWalls(walls);
  const connections: FlipWallConnection[] = [];
  for (let index = 0; index < joinable.length - 1; index += 1) {
    connections.push(joint(joinable[index]!, "right", joinable[index + 1]!, "left"));
  }
  return connections;
}

export function inferFlipKitchenShape(walls: readonly FlipWallGraphWall[]): FlipKitchenShape {
  const kinds = new Set(walls.map(resolvedKind));
  const perimeterCount = walls.filter(isJoinablePerimeterWall).length;
  if (perimeterCount <= 1) return "one_wall";
  if (kinds.has("back") && kinds.has("front") && !kinds.has("left") && !kinds.has("right")) {
    return "galley";
  }
  if (kinds.has("back") && kinds.has("left") && kinds.has("right")) return "u_shape";
  if (
    (kinds.has("back") && (kinds.has("left") || kinds.has("right"))) ||
    (kinds.has("front") && (kinds.has("left") || kinds.has("right")))
  ) {
    return "l_shape";
  }
  if (perimeterCount >= 5 || walls.some((wall) => resolvedKind(wall) === "other")) {
    return "continuous";
  }
  return perimeterCount === 2 ? "l_shape" : "u_shape";
}

function connectedWallIds(connections: readonly FlipWallConnection[]): Set<number> {
  const ids = new Set<number>();
  for (const connection of connections) {
    ids.add(connection.fromWallId);
    ids.add(connection.toWallId);
  }
  return ids;
}

export function unconnectedFlipPerimeterWallIds(
  kitchenShape: FlipKitchenShape,
  walls: readonly FlipWallGraphWall[],
  connections: readonly FlipWallConnection[],
): number[] {
  if (kitchenShape !== "l_shape" && kitchenShape !== "u_shape" && kitchenShape !== "continuous") {
    return [];
  }
  const connected = connectedWallIds(connections);
  return walls
    .filter((wall) => isJoinablePerimeterWall(wall) && !connected.has(wall.id))
    .map((wall) => wall.id);
}

export function resolveFlipWallGraph(input: {
  kitchenShape?: FlipKitchenShape | null;
  wallConnections?: readonly unknown[] | null;
  walls: readonly FlipWallGraphWall[];
}): FlipWallGraph {
  const kitchenShape = isFlipKitchenShape(input.kitchenShape)
    ? input.kitchenShape
    : inferFlipKitchenShape(input.walls);
  const supplied = normalizeFlipWallConnections(input.wallConnections);
  const wallConnections =
    supplied.length > 0 ? supplied : inferFlipWallConnections(kitchenShape, input.walls);
  return {
    kitchenShape,
    wallConnections,
    unconnectedPerimeterWallIds: unconnectedFlipPerimeterWallIds(
      kitchenShape,
      input.walls,
      wallConnections,
    ),
  };
}

export function encodeFlipLayoutNote(graph: Pick<FlipWallGraph, "kitchenShape" | "wallConnections">): string {
  return `${FLIP_LAYOUT_NOTE_PREFIX}${JSON.stringify({
    kitchenShape: graph.kitchenShape,
    wallConnections: graph.wallConnections,
  })}`;
}

export function decodeFlipLayoutNote(
  note: string | null | undefined,
): Pick<FlipWallGraph, "kitchenShape" | "wallConnections"> | null {
  if (!note || !note.startsWith(FLIP_LAYOUT_NOTE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(note.slice(FLIP_LAYOUT_NOTE_PREFIX.length)) as {
      kitchenShape?: unknown;
      wallConnections?: unknown;
    };
    if (!isFlipKitchenShape(parsed.kitchenShape)) return null;
    return {
      kitchenShape: parsed.kitchenShape,
      wallConnections: normalizeFlipWallConnections(
        Array.isArray(parsed.wallConnections) ? parsed.wallConnections : [],
      ),
    };
  } catch {
    return null;
  }
}

export function stripFlipLayoutNotes(notes: readonly string[] | null | undefined): string[] {
  return (notes ?? []).filter((note) => !note.startsWith(FLIP_LAYOUT_NOTE_PREFIX));
}

export function readFlipLayoutFromNotes(
  notes: readonly string[] | null | undefined,
): Pick<FlipWallGraph, "kitchenShape" | "wallConnections"> | null {
  for (const note of notes ?? []) {
    const decoded = decodeFlipLayoutNote(note);
    if (decoded) return decoded;
  }
  return null;
}

export function withFlipLayoutNote(
  notes: readonly string[] | null | undefined,
  graph: Pick<FlipWallGraph, "kitchenShape" | "wallConnections">,
): string[] {
  return [...stripFlipLayoutNotes(notes), encodeFlipLayoutNote(graph)];
}

export function flipWallGraphView(graph: FlipWallGraph) {
  return {
    kitchenShape: graph.kitchenShape,
    wallConnections: graph.wallConnections,
    unconnectedPerimeterWallIds: graph.unconnectedPerimeterWallIds,
  };
}

export function isFlipJoinablePerimeterKind(kind: string, label?: string | null): boolean {
  const resolved = resolveFlipWallKind(kind, label);
  return resolved !== "island" && resolved !== "peninsula" && (isFlipPerimeterWallKind(resolved) || resolved === "other");
}

/**
 * Choose the project wall that receives a return wall seen in a corner photo.
 * New projects only have neutral "Wall 1–4" slots, so an unused neutral wall is
 * taken when none is named left or right. `kind` and `primaryKind` record which
 * way the kitchen turns; without them it stays one straight run.
 */
export function pickFlipReturnWallSlot<T extends { id: number; kind: string; label: string }>(input: {
  walls: readonly T[];
  occupiedWallIds: ReadonlySet<number>;
  primaryWallId: number;
  side: "left" | "right";
  label: string;
  kitchenShape?: FlipKitchenShape | null;
}): { wall: T; kind: "left" | "right" | null; primaryKind: "back" | null } | null {
  if (input.kitchenShape === "l_shape") {
    // An L has one other wall. Whatever it was called, that is the wall this corner turns into.
    const others = sortedJoinableWalls(input.walls).filter((wall) => wall.id !== input.primaryWallId) as unknown as T[];
    const kindOf = (wall: T) => resolveFlipWallKind(wall.kind, wall.label);
    const other = others.find((wall) => input.occupiedWallIds.has(wall.id)) ?? others.find((wall) => kindOf(wall) !== "other") ?? others[0];
    if (!other || input.occupiedWallIds.has(other.id)) return null;
    const main = input.walls.find((entry) => entry.id === input.primaryWallId);
    const mainKind = main ? kindOf(main) : null;
    const turns = mainKind === "back" || mainKind === "other";
    return { wall: other, kind: turns ? input.side : null, primaryKind: mainKind === "other" ? "back" : null };
  }
  const label = input.label.trim().toLowerCase();
  const free = input.walls.filter((wall) => wall.id !== input.primaryWallId && !input.occupiedWallIds.has(wall.id));
  const named =
    free.find((wall) => wall.kind === input.side) ??
    free.find((wall) => wall.label.trim().toLowerCase() === label) ??
    free.find((wall) => wall.label.trim().toLowerCase().includes(input.side));
  const wall = named ?? free.find((entry) => resolveFlipWallKind(entry.kind, entry.label) === "other");
  if (!wall) return null;
  const primary = input.walls.find((entry) => entry.id === input.primaryWallId);
  const primaryKind = primary ? resolveFlipWallKind(primary.kind, primary.label) : null;
  const taken = (kind: string) => input.walls.some((entry) => entry.id !== wall.id && resolveFlipWallKind(entry.kind, entry.label) === kind);
  const canTurn = primaryKind === "back" || (primaryKind === "other" && !taken("back"));
  if (resolveFlipWallKind(wall.kind, wall.label) !== "other" || !canTurn || taken(input.side)) {
    return { wall, kind: null, primaryKind: null };
  }
  return { wall, kind: input.side, primaryKind: primaryKind === "other" ? "back" : null };
}
