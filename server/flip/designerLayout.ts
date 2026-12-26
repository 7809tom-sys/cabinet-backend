/**
 * Convert Flip wall detections into the Designer's saved `PlacedCabinet[]`
 * and `RoomData` shapes so `/design?load=<id>` reopens a furnished room.
 *
 * Coordinates follow DesignTool.wallPlacementAt for a rectangular room:
 * top/bottom walls run left-to-right in X, left/right walls run top-to-bottom
 * in Y. Photo-left is reversed on the bottom and left walls, matching the
 * existing Flip opening offset convention.
 */

import {
  FLIP_ADA_BASE_HEIGHT_IN,
  FLIP_STANDARD_BASE_HEIGHT_IN,
  type FlipIntakePreferences,
} from "../../shared/flipIntake";
import type { FlipBoundingBox, FlipItemKind } from "../../shared/flipLayout";
import {
  classifyFlipCornerBase,
  isFlipBlindCornerItem,
  isFlipEasyReachItem,
  isFlipLazySusanItem,
} from "../../shared/flipBlindCorner";
import {
  FLIP_ISLAND_AISLE_CLEARANCE_IN,
  stitchFlipWallLayout,
} from "../../shared/flipLayoutStitch";
import { resolveFlipWallKind } from "../../shared/flipMyKitchen";
import {
  resolveFlipWallGraph,
  type FlipKitchenShape,
  type FlipWallConnection,
  type FlipWallEnd,
} from "../../shared/flipWallGraph";

export type FlipDesignerWallSide = "top" | "bottom" | "left" | "right" | "island";

export type FlipDesignerSourceItem = {
  id?: number | null;
  kind: FlipItemKind | string;
  label: string;
  leftIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  bottomIn: number | null;
  needsInput?: boolean;
  aiLeftIn?: number | null;
  aiWidthIn?: number | null;
  bbox?: FlipBoundingBox | null;
};

export type FlipDesignerSourceWall = {
  id: number;
  kind: string;
  label?: string;
  lengthIn: number | null;
  items: readonly FlipDesignerSourceItem[];
};

export type FlipDesignerPlacedCabinet = {
  uid: string;
  cabinetId: number;
  masterCode: string;
  description: string;
  placement: "base" | "wall" | "tall" | "appliance";
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
  rotation: number;
  wallId: FlipDesignerWallSide;
  wallOffset: number;
  mountBottom?: number | null;
  /** Tells the designer this height was measured, so it is not re-hung at the standard line. */
  mountBottomAdjusted?: boolean;
  category?: string | null;
};

export type FlipDesignerOpening = {
  uid: string;
  kind: "window" | "door";
  label: string;
  side: FlipDesignerWallSide;
  offset: number;
  width: number;
  height: number;
  sill: number;
};

export type FlipDesignerRoomData = {
  width: number;
  depth: number;
  isAda: boolean;
  flipIntake: FlipIntakePreferences;
  ceilingHeight?: number;
  flipDetectionKey?: string;
  persistedEntities?: {
    openings: FlipDesignerOpening[];
    sinks: unknown[];
    potFillers: unknown[];
    island: null;
    furniture: unknown[];
    ponyWalls: unknown[];
  };
};

export type FlipDesignerLayout = {
  placedCabinets: FlipDesignerPlacedCabinet[];
  openings: FlipDesignerOpening[];
  roomData: FlipDesignerRoomData;
  detectionKey: string;
};

const SIDE_FOR_WALL_KIND: Record<string, FlipDesignerWallSide> = {
  back: "top",
  right: "right",
  front: "bottom",
  left: "left",
};

/** Preferred Designer sides when a Flip wall has no explicit back/right/front/left role. */
const OTHER_WALL_SIDE_ORDER: readonly FlipDesignerWallSide[] = ["top", "right", "bottom", "left"];

/**
 * Photo-left / photo-right neighbours for a rectangular Designer room.
 * Bottom and left walls reverse photo-left, matching photoLeftToWallOffset.
 */
const NEIGHBOR_SIDE_FOR_PHOTO_END: Record<
  Exclude<FlipDesignerWallSide, "island">,
  Record<FlipWallEnd, Exclude<FlipDesignerWallSide, "island">>
> = {
  top: { left: "left", right: "right" },
  right: { left: "top", right: "bottom" },
  bottom: { left: "right", right: "left" },
  left: { left: "bottom", right: "top" },
};

const BASE_DEPTH_IN = 24;
const WALL_DEPTH_IN = 12;
const TALL_DEPTH_IN = 24;
const RANGE_DEPTH_IN = 25;
const FRIDGE_DEPTH_IN = 30;
const HOOD_DEPTH_IN = 18;
const MICROWAVE_DEPTH_IN = 15;
const DEFAULT_WALL_HEIGHT_IN = 30;
const DEFAULT_TALL_HEIGHT_IN = 84;
const DEFAULT_WALL_MOUNT_IN = 54;
const DEFAULT_DOOR_HEIGHT_IN = 80;
const DOOR_OVERLAP_MIN_IN = 0.25;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positive(value: number | null | undefined): number | null {
  const next = finite(value);
  return next != null && next > 0 ? next : null;
}

function photoLeftToWallOffset(
  side: FlipDesignerWallSide,
  sideLength: number,
  imageLeft: number,
  width: number,
): number {
  const clampedLeft = Math.max(0, Math.min(Math.max(0, sideLength - width), imageLeft));
  const offset =
    side === "bottom" || side === "left" ? sideLength - clampedLeft - width : clampedLeft;
  return round3(Math.max(0, Math.min(Math.max(0, sideLength - width), offset)));
}

function wallPlacementAt(
  along: number,
  width: number,
  depth: number,
  side: FlipDesignerWallSide,
  room: { width: number; depth: number },
): { x: number; y: number; rotation: number; wallId: FlipDesignerWallSide; wallOffset: number } {
  const horizontal = side === "top" || side === "bottom";
  const rotation = horizontal ? 0 : 90;
  const runLength = horizontal ? room.width : room.depth;
  const clampedAlong = Math.max(0, Math.min(Math.max(0, runLength - width), along));
  let x = 0;
  let y = 0;
  if (side === "top") {
    y = 0;
    x = clampedAlong;
  } else if (side === "bottom") {
    y = Math.max(0, room.depth - depth);
    x = clampedAlong;
  } else if (side === "left") {
    x = 0;
    y = clampedAlong;
  } else {
    x = Math.max(0, room.width - depth);
    y = clampedAlong;
  }
  return { x: round3(x), y: round3(y), rotation, wallId: side, wallOffset: round3(clampedAlong) };
}

function roundedWidthCode(width: number): string {
  return String(Math.max(1, Math.round(width)));
}

function cabinetMasterCode(kind: string, width: number, height: number, label = ""): string {
  const w = roundedWidthCode(width);
  if (kind === "wall_cabinet" || kind === "wall_filler") return `W${w}${Math.max(1, Math.round(height))}`;
  if (kind === "tall_cabinet") return `T${w}${Math.max(1, Math.round(height))}`;
  if (kind === "base_filler" || kind === "end_panel") return `BF${w}`;
  const cornerClass = classifyFlipCornerBase({ kind, label });
  if (cornerClass === "blind_corner" || isFlipBlindCornerItem({ kind, label })) return `BBC${w}`;
  if (cornerClass === "lazy_susan" || isFlipLazySusanItem({ kind, label })) return `LS${w}`;
  if (cornerClass === "easy_reach" || isFlipEasyReachItem({ kind, label })) return `ERB${w}`;
  return `B${w}`;
}

/** Seat an L-shaped corner base in its room corner, turned the way the designer turns it. */
function lCornerSpot(
  side: FlipDesignerWallSide,
  along: number,
  size: number,
  room: { width: number; depth: number },
): { x: number; y: number; rotation: number; wallId: FlipDesignerWallSide; wallOffset: number } | null {
  const horizontal = side === "top" || side === "bottom";
  const sideLength = horizontal ? room.width : room.depth;
  const atStart = along <= 3;
  const atEnd = along + size >= sideLength - 3;
  if (!atStart && !atEnd) return null;
  const right = side === "right" || (horizontal && !atStart);
  const bottom = side === "bottom" || (!horizontal && !atStart);
  const x = round3(Math.max(0, right ? room.width - size : 0));
  const y = round3(Math.max(0, bottom ? room.depth - size : 0));
  if (!right && !bottom) return { x, y, rotation: 0, wallId: "top", wallOffset: 0 };
  if (right && !bottom) return { x, y, rotation: 90, wallId: "right", wallOffset: 0 };
  if (right) return { x, y, rotation: 180, wallId: "bottom", wallOffset: x };
  return { x, y, rotation: 270, wallId: "left", wallOffset: y };
}

function applianceSpec(
  kind: string,
  width: number,
): { masterCode: string; depth: number; height: number; placement: "appliance" | "wall" } | null {
  if (kind === "range") {
    return { masterCode: width >= 33 ? "RANGE-36" : "RANGE-30", depth: RANGE_DEPTH_IN, height: 36, placement: "appliance" };
  }
  if (kind === "refrigerator") {
    return { masterCode: width >= 33 ? "FRIDGE-36" : "FRIDGE-30", depth: FRIDGE_DEPTH_IN, height: 70, placement: "appliance" };
  }
  if (kind === "dishwasher") {
    return { masterCode: "DW-24", depth: 24, height: FLIP_STANDARD_BASE_HEIGHT_IN, placement: "appliance" };
  }
  if (kind === "hood") {
    return { masterCode: width >= 33 ? "HOOD-36" : "HOOD-30", depth: HOOD_DEPTH_IN, height: 18, placement: "wall" };
  }
  if (kind === "microwave") {
    return { masterCode: "MW-30", depth: MICROWAVE_DEPTH_IN, height: 16, placement: "wall" };
  }
  return null;
}

function isPlaceableCabinetKind(kind: string): boolean {
  return (
    kind === "base_cabinet" ||
    kind === "wall_cabinet" ||
    kind === "tall_cabinet" ||
    kind === "base_filler" ||
    kind === "wall_filler" ||
    kind === "end_panel"
  );
}

const HAIRLINE_OVERLAP_MAX_IN = 0.5;

/**
 * The designer drops any item that overlaps its neighbour, even by 1/16 in.
 * Slide items past hairline overlaps (rounding, small edits) so none is lost.
 * Real overlaps are left alone for the designer to report.
 */
export function healFlipHairlineOverlaps<T extends FlipDesignerSourceItem>(
  items: readonly T[],
  wallLengthIn: number,
): T[] {
  const healed = items.map((item) => ({ ...item }));
  const heal = (row: T[]) => {
    row.sort((a, b) => (a.leftIn as number) - (b.leftIn as number));
    for (let index = 1; index < row.length; index += 1) {
      const end = (row[index - 1]!.leftIn as number) + (row[index - 1]!.widthIn as number);
      const overlap = end - (row[index]!.leftIn as number);
      if (overlap > 0.0005 && overlap <= HAIRLINE_OVERLAP_MAX_IN) row[index]!.leftIn = round3(end);
    }
    let limit = wallLengthIn;
    for (let index = row.length - 1; index >= 0; index -= 1) {
      const item = row[index]!;
      const excess = (item.leftIn as number) + (item.widthIn as number) - limit;
      if (excess <= 0.0005 || excess > HAIRLINE_OVERLAP_MAX_IN) break;
      if ((item.leftIn as number) >= excess) item.leftIn = round3((item.leftIn as number) - excess);
      else item.widthIn = round3((item.widthIn as number) - excess);
      limit = item.leftIn as number;
    }
  };
  const sized = healed.filter((item) => finite(item.leftIn) != null && positive(item.widthIn) != null);
  heal(
    sized.filter((item) =>
      ["base_cabinet", "base_filler", "tall_cabinet", "end_panel", "range", "refrigerator", "dishwasher"].includes(
        item.kind,
      ),
    ),
  );
  heal(sized.filter((item) => item.kind === "wall_cabinet" || item.kind === "wall_filler"));
  return healed;
}

function spansOverlap(aLeft: number, aWidth: number, bLeft: number, bWidth: number): boolean {
  return Math.min(aLeft + aWidth, bLeft + bWidth) - Math.max(aLeft, bLeft) > DOOR_OVERLAP_MIN_IN;
}

export function flipDetectionLayoutKey(walls: readonly FlipDesignerSourceWall[]): string {
  return walls
    .map((wall) => {
      const items = wall.items
        .map((item) =>
          [
            item.id ?? "",
            item.kind,
            item.leftIn ?? "",
            item.widthIn ?? "",
            item.heightIn ?? "",
            item.bottomIn ?? "",
          ].join(":"),
        )
        .join(",");
      return `${wall.id}:${wall.kind}:${wall.lengthIn ?? ""}:${items}`;
    })
    .join("|");
}

function genuineDoors(items: readonly FlipDesignerSourceItem[], wallLength: number): FlipDesignerSourceItem[] {
  return items.filter((item) => {
    if (item.kind !== "door_opening") return false;
    const left = finite(item.leftIn);
    const width = positive(item.widthIn);
    if (left == null || width == null) return false;
    return left >= -0.001 && left + width <= wallLength + 0.5;
  });
}

function cabinetClearsDoors(
  item: FlipDesignerSourceItem,
  doors: readonly FlipDesignerSourceItem[],
): boolean {
  const left = finite(item.leftIn);
  const width = positive(item.widthIn);
  if (left == null || width == null) return true;
  return !doors.some((door) => {
    const doorLeft = finite(door.leftIn);
    const doorWidth = positive(door.widthIn);
    if (doorLeft == null || doorWidth == null) return false;
    return spansOverlap(left, width, doorLeft, doorWidth);
  });
}

function designerSideLength(
  side: FlipDesignerWallSide,
  room: { width: number; depth: number },
): number {
  return side === "top" || side === "bottom" ? room.width : room.depth;
}

function wallFitsDesignerSide(
  wallLength: number | null,
  side: FlipDesignerWallSide,
  room: { width: number; depth: number },
): boolean {
  return wallLength != null && Math.abs(wallLength - designerSideLength(side, room)) <= 1;
}

/** A wall shorter than its room side still fits; only a longer one does not. */
function wallFitsWithinSide(
  wallLength: number | null,
  side: FlipDesignerWallSide,
  room: { width: number; depth: number },
): boolean {
  return wallLength != null && wallLength <= designerSideLength(side, room) + 1;
}

function connectionEndOnWall(connection: FlipWallConnection, wallId: number): FlipWallEnd | null {
  if (connection.fromWallId === wallId) return connection.fromEnd;
  if (connection.toWallId === wallId) return connection.toEnd;
  return null;
}

function connectedWallId(connection: FlipWallConnection, wallId: number): number | null {
  if (connection.fromWallId === wallId) return connection.toWallId;
  if (connection.toWallId === wallId) return connection.fromWallId;
  return null;
}

function firstUnusedFittingSide(
  wallLength: number | null,
  usedSides: ReadonlySet<FlipDesignerWallSide>,
  room: { width: number; depth: number },
  preferred: readonly FlipDesignerWallSide[],
): FlipDesignerWallSide | null {
  for (const side of preferred) {
    if (side === "island" || usedSides.has(side)) continue;
    if (wallFitsDesignerSide(wallLength, side, room)) return side;
  }
  return null;
}

/**
 * Map Flip walls onto Designer sides. Explicit back/right/front/left roles keep
 * their historical sides. Neutral `other` walls (Wall 1–4) take unused sides:
 * first along stored/inferred joints, then in wall order starting at back.
 */
export function assignFlipDesignerWallSides(input: {
  walls: readonly Pick<FlipDesignerSourceWall, "id" | "kind" | "label" | "lengthIn">[];
  room: { width: number; depth: number };
  kitchenShape?: FlipKitchenShape | null;
  wallConnections?: readonly FlipWallConnection[] | null;
}): Map<number, FlipDesignerWallSide> {
  const assigned = new Map<number, FlipDesignerWallSide>();
  const usedSides = new Set<FlipDesignerWallSide>();
  const resolved = input.walls.map((wall) => ({
    ...wall,
    resolvedKind: resolveFlipWallKind(wall.kind, wall.label),
    lengthIn: positive(wall.lengthIn),
  }));

  const occupy = (wallId: number, side: FlipDesignerWallSide) => {
    assigned.set(wallId, side);
    usedSides.add(side);
  };

  for (const wall of resolved) {
    const side = SIDE_FOR_WALL_KIND[wall.resolvedKind];
    if (!side || usedSides.has(side)) continue;
    if (!wallFitsWithinSide(wall.lengthIn, side, input.room)) continue;
    occupy(wall.id, side);
  }

  const graph = resolveFlipWallGraph({
    kitchenShape: input.kitchenShape,
    wallConnections: input.wallConnections,
    walls: resolved,
  });

  const assignOtherWall = (wall: (typeof resolved)[number], preferred: readonly FlipDesignerWallSide[]) => {
    if (assigned.has(wall.id) || wall.resolvedKind !== "other") return false;
    const side = firstUnusedFittingSide(wall.lengthIn, usedSides, input.room, preferred);
    if (!side) return false;
    occupy(wall.id, side);
    return true;
  };

  // Seed the first neutral wall so later joints have a Designer side to attach to.
  if (assigned.size === 0) {
    const firstOther = resolved.find((wall) => wall.resolvedKind === "other");
    if (firstOther) assignOtherWall(firstOther, OTHER_WALL_SIDE_ORDER);
  }

  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const wall of resolved) {
      if (assigned.has(wall.id) || wall.resolvedKind !== "other") continue;
      const preferred: FlipDesignerWallSide[] = [];
      for (const connection of graph.wallConnections) {
        const neighborId = connectedWallId(connection, wall.id);
        if (neighborId == null) continue;
        const neighborSide = assigned.get(neighborId);
        if (!neighborSide || neighborSide === "island") continue;
        const neighborEnd = connectionEndOnWall(connection, neighborId);
        if (!neighborEnd) continue;
        preferred.push(NEIGHBOR_SIDE_FOR_PHOTO_END[neighborSide][neighborEnd]);
      }
      if (preferred.length === 0) continue;
      if (assignOtherWall(wall, preferred)) progressed = true;
    }
  }

  for (const wall of resolved) {
    assignOtherWall(wall, OTHER_WALL_SIDE_ORDER);
  }

  // Facing walls can differ in length. Rather than losing a shorter wall and all
  // of its cabinets, give it the first free side it fits within.
  for (const wall of resolved) {
    if (assigned.has(wall.id) || wall.resolvedKind !== "other") continue;
    const side = OTHER_WALL_SIDE_ORDER.find(
      (candidate) => !usedSides.has(candidate) && wallFitsWithinSide(wall.lengthIn, candidate, input.room),
    );
    if (side) occupy(wall.id, side);
  }

  return assigned;
}

export function buildFlipDesignerLayout(input: {
  width: number;
  depth: number;
  ceilingHeightIn?: number | null;
  isAda: boolean;
  flipIntake: FlipIntakePreferences;
  walls: readonly FlipDesignerSourceWall[];
  kitchenShape?: FlipKitchenShape | null;
  wallConnections?: readonly FlipWallConnection[] | null;
}): FlipDesignerLayout {
  const room = { width: input.width, depth: input.depth };
  const ceiling = positive(input.ceilingHeightIn) ?? 96;
  const baseHeight = input.isAda ? FLIP_ADA_BASE_HEIGHT_IN : FLIP_STANDARD_BASE_HEIGHT_IN;
  const placedCabinets: FlipDesignerPlacedCabinet[] = [];
  const openings: FlipDesignerOpening[] = [];
  const stitchedWalls = stitchFlipWallLayout(
    input.walls.map((wall) => ({
      ...wall,
      label: wall.label ?? wall.kind,
    })),
    {
      kitchenShape: input.kitchenShape,
      wallConnections: input.wallConnections,
      baseHeightIn: baseHeight,
    },
  ).walls;
  const sideByWallId = assignFlipDesignerWallSides({
    walls: stitchedWalls,
    room,
    kitchenShape: input.kitchenShape,
    wallConnections: input.wallConnections,
  });

  for (const wall of stitchedWalls) {
    const resolvedKind = resolveFlipWallKind(wall.kind, wall.label);
    if (resolvedKind === "island") {
      const wallLength = positive(wall.lengthIn) ?? room.width;
      let along = 0;
      const islandY = Math.min(
        Math.max(BASE_DEPTH_IN + FLIP_ISLAND_AISLE_CLEARANCE_IN, 0),
        Math.max(0, room.depth - BASE_DEPTH_IN),
      );
      const islandX0 = Math.max(0, (room.width - wallLength) / 2);
      for (const item of wall.items) {
        const left = finite(item.leftIn);
        const width = positive(item.widthIn);
        if (left == null || width == null) continue;
        if (item.kind === "sink" || item.kind === "unknown" || item.kind === "window" || item.kind === "door_opening") {
          continue;
        }
        const appliance = applianceSpec(item.kind, width);
        const isCabinet = isPlaceableCabinetKind(item.kind);
        if (!appliance && !isCabinet) continue;
        const placement = appliance
          ? appliance.placement
          : item.kind === "wall_cabinet" || item.kind === "wall_filler"
            ? "wall"
            : item.kind === "tall_cabinet"
              ? "tall"
              : "base";
        if (placement === "wall") continue;
        const height =
          appliance?.height ??
          (placement === "base"
            ? baseHeight
            : positive(item.heightIn) ?? DEFAULT_TALL_HEIGHT_IN);
        const depth =
          appliance?.depth ?? (placement === "tall" ? TALL_DEPTH_IN : BASE_DEPTH_IN);
        placedCabinets.push({
          uid: `flip-item-${item.id ?? `${wall.id}-${placedCabinets.length}`}`,
          cabinetId: 0,
          masterCode: appliance?.masterCode ?? cabinetMasterCode(item.kind, width, height, item.label),
          description: item.label,
          placement,
          x: round3(islandX0 + Math.max(0, left)),
          y: round3(islandY),
          width: round3(width),
          depth,
          height: round3(height),
          rotation: 0,
          wallId: "island",
          wallOffset: round3(along),
          category: isCabinet ? "cabinet" : "appliance",
        });
        along += width;
      }
      continue;
    }
    const side = sideByWallId.get(wall.id);
    if (!side || side === "island") continue;
    const wallLength = positive(wall.lengthIn);
    const sideLength = designerSideLength(side, room);
    if (wallLength == null || wallLength > sideLength + 1) continue;
    // Measure from this wall's own corner when it is shorter than the room side.
    const runLength = sideLength - wallLength > 1 ? wallLength : sideLength;

    const doors = genuineDoors(wall.items, wallLength);
    for (const item of healFlipHairlineOverlaps(wall.items, runLength)) {
      const left = finite(item.leftIn);
      const width = positive(item.widthIn);
      if (left == null || width == null) continue;

      if (item.kind === "window" || item.kind === "door_opening") {
        if (item.needsInput) continue;
        const height = positive(item.heightIn) ?? (item.kind === "door_opening" ? DEFAULT_DOOR_HEIGHT_IN : 36);
        if (width > runLength) continue;
        const imageLeft = Math.max(0, Math.min(runLength - width, left));
        const offset = photoLeftToWallOffset(side, runLength, imageLeft, width);
        const openingHeight = Math.min(height, ceiling);
        if (openingHeight <= 0) continue;
        const bottom = finite(item.bottomIn) ?? 0;
        const sill =
          item.kind === "window" ? Math.max(0, Math.min(ceiling - openingHeight, bottom)) : 0;
        openings.push({
          uid: `flip-opening-${item.id ?? `${wall.id}-${openings.length}`}`,
          kind: item.kind === "window" ? "window" : "door",
          label: item.label,
          side,
          offset,
          width: round3(width),
          height: round3(openingHeight),
          sill: round3(sill),
        });
        continue;
      }

      if (item.kind === "sink" || item.kind === "unknown") continue;
      if (isPlaceableCabinetKind(item.kind) && !cabinetClearsDoors(item, doors)) continue;

      const appliance = applianceSpec(item.kind, width);
      const isCabinet = isPlaceableCabinetKind(item.kind);
      if (!appliance && !isCabinet) continue;

      const placement = appliance
        ? appliance.placement
        : item.kind === "wall_cabinet" || item.kind === "wall_filler"
          ? "wall"
          : item.kind === "tall_cabinet"
            ? "tall"
            : "base";
      const height =
        appliance?.height ??
        (placement === "base"
          ? baseHeight
          : positive(item.heightIn) ?? (placement === "tall" ? DEFAULT_TALL_HEIGHT_IN : DEFAULT_WALL_HEIGHT_IN));
      const depth =
        appliance?.depth ??
        (placement === "wall" ? WALL_DEPTH_IN : placement === "tall" ? TALL_DEPTH_IN : BASE_DEPTH_IN);
      const along = photoLeftToWallOffset(side, runLength, left, width);
      const cornerSpot =
        item.kind === "base_cabinet" && (isFlipEasyReachItem(item) || isFlipLazySusanItem(item))
          ? lCornerSpot(side, along, width, room)
          : null;
      const spot = cornerSpot ?? wallPlacementAt(along, width, depth, side, room);
      const mountBottom =
        placement === "wall"
          ? finite(item.bottomIn) ?? DEFAULT_WALL_MOUNT_IN
          : undefined;
      placedCabinets.push({
        uid: `flip-item-${item.id ?? `${wall.id}-${placedCabinets.length}`}`,
        cabinetId: 0,
        masterCode: appliance?.masterCode ?? cabinetMasterCode(item.kind, width, height, item.label),
        description: item.label,
        placement,
        x: spot.x,
        y: spot.y,
        width: round3(width),
        depth: cornerSpot ? round3(width) : depth,
        height: round3(height),
        rotation: spot.rotation,
        wallId: spot.wallId,
        wallOffset: spot.wallOffset,
        ...(mountBottom != null ? { mountBottom: round3(mountBottom) } : {}),
        ...(item.kind === "wall_cabinet" &&
        finite(item.bottomIn) != null &&
        Math.abs((finite(item.bottomIn) as number) - DEFAULT_WALL_MOUNT_IN) > 0.5
          ? { mountBottomAdjusted: true }
          : {}),
        category: isCabinet ? "cabinet" : "appliance",
      });
    }
  }

  const detectionKey = flipDetectionLayoutKey(input.walls);
  const roomData: FlipDesignerRoomData = {
    width: input.width,
    depth: input.depth,
    isAda: input.isAda,
    flipIntake: input.flipIntake,
    flipDetectionKey: detectionKey,
    ...(positive(input.ceilingHeightIn) != null ? { ceilingHeight: input.ceilingHeightIn as number } : {}),
    persistedEntities: {
      openings,
      sinks: [],
      potFillers: [],
      island: null,
      furniture: [],
      ponyWalls: [],
    },
  };

  return { placedCabinets, openings, roomData, detectionKey };
}

export function flipDesignerLayoutNeedsRefresh(input: {
  existingPlacedCabinets: unknown;
  existingRoomData: unknown;
  nextDetectionKey: string;
}): boolean {
  const placed = Array.isArray(input.existingPlacedCabinets) ? input.existingPlacedCabinets : [];
  if (placed.length === 0) return true;
  const room = input.existingRoomData && typeof input.existingRoomData === "object"
    ? (input.existingRoomData as { flipDetectionKey?: unknown; persistedEntities?: { openings?: unknown } })
    : null;
  if (!room || room.flipDetectionKey !== input.nextDetectionKey) return true;
  const openings = room.persistedEntities?.openings;
  return !Array.isArray(openings);
}
