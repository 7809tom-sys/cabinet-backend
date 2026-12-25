/**
 * Stitch Flip wall elevations into one kitchen: join adjacent 90° perimeter
 * corners, count a shared corner cabinet once, and keep islands free-standing.
 */

import {
  classifyFlipCornerBase,
  enforceGeometricBlindCornerRule,
  isFlipBlindCornerItem,
  isFlipEasyReachOrLazySusanItem,
  isFlipNinetyDegreeCorner,
} from "./flipBlindCorner";
import { resolveFlipWallKind, type FlipWallKind } from "./flipMyKitchen";
import {
  resolveFlipWallGraph,
  type FlipKitchenShape,
  type FlipWallConnection,
  type FlipWallEnd,
} from "./flipWallGraph";

export const FLIP_CORNER_BASE_RETURN_IN = 24;
export const FLIP_CORNER_UPPER_RETURN_IN = 12;
export const FLIP_ISLAND_AISLE_CLEARANCE_IN = 42;
const CORNER_ENDPOINT_TOLERANCE_IN = 3;
const CORNER_WIDTH_TOLERANCE_IN = 3;

const CORNER_SKU_RE =
  /\b(ERB?\d*|BER\d*|LSB?\d*|LS\d+|BCR[A-Z0-9-]*|BBC[A-Z0-9-]*|DCW24[A-Z0-9-]*|WDC24[A-Z0-9-]*)\b/i;

const KEEP_WALL_RANK: Record<FlipWallKind, number> = {
  back: 0,
  front: 1,
  left: 2,
  right: 3,
  peninsula: 4,
  island: 5,
  other: 6,
};

export type FlipStitchItem = {
  id?: number | null;
  kind: string;
  label: string;
  leftIn: number | null;
  widthIn: number | null;
  heightIn?: number | null;
  bottomIn?: number | null;
  notes?: string | null;
};

export type FlipStitchWall<TItem extends FlipStitchItem = FlipStitchItem> = {
  id: number;
  label: string;
  kind: string;
  lengthIn: number | null;
  sortOrder?: number;
  items: readonly TItem[];
};

export type FlipSharedCorner<TItem extends FlipStitchItem = FlipStitchItem> = {
  wallIds: [number, number];
  kinds: [FlipWallKind, FlipWallKind];
  labels: [string, string];
  angleDeg: number;
  ends: [FlipWallEnd, FlipWallEnd];
  sharedItems: Array<{
    keepWallId: number;
    dropWallId: number;
    keepItem: TItem;
    dropItem: TItem;
    returnDepthIn: number;
  }>;
  returnDepthIn: { base: typeof FLIP_CORNER_BASE_RETURN_IN; upper: typeof FLIP_CORNER_UPPER_RETURN_IN };
};

export type FlipStitchedIsland = {
  wallId: number;
  label: string;
  lengthIn: number | null;
  standalone: true;
  aisleClearanceIn: typeof FLIP_ISLAND_AISLE_CLEARANCE_IN;
};

export type FlipStitchedLayout<TWall extends FlipStitchWall = FlipStitchWall> = {
  walls: Array<TWall & { kind: FlipWallKind; items: TWall["items"] }>;
  corners: Array<FlipSharedCorner<TWall["items"][number]>>;
  islands: FlipStitchedIsland[];
  droppedItemKeys: string[];
  uniqueCabinetCount: number;
};

export function flipStitchItemKey(wallId: number, item: FlipStitchItem, index: number): string {
  return `${wallId}:${item.id ?? `i${index}`}`;
}

export function isFlipCornerCabinetItem(item: Pick<FlipStitchItem, "kind" | "label">): boolean {
  const label = item.label ?? "";
  if (CORNER_SKU_RE.test(label) || /\bcorner\b/i.test(label)) return true;
  if (isFlipBlindCornerItem(item) || isFlipEasyReachOrLazySusanItem(item)) return true;
  if (/\b(easy[_ -]?reach|lazy[_ -]?susan|blind[_ -]?corner)\b/i.test(label)) return true;
  return false;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positive(value: number | null | undefined): number | null {
  const next = finite(value);
  return next != null && next > 0 ? next : null;
}

export function flipCornerReturnDepthIn(kind: string): number {
  return kind === "wall_cabinet" || kind === "wall_filler" ? FLIP_CORNER_UPPER_RETURN_IN : FLIP_CORNER_BASE_RETURN_IN;
}

function itemPlane(kind: string): "base" | "upper" | "other" {
  if (kind === "wall_cabinet" || kind === "wall_filler") return "upper";
  if (
    kind === "base_cabinet" ||
    kind === "tall_cabinet" ||
    kind === "base_filler" ||
    kind === "end_panel"
  ) {
    return "base";
  }
  return "other";
}

function sitsAtWallEndpoint(item: FlipStitchItem, wallLengthIn: number | null): boolean {
  return sitsAtWallEnd(item, wallLengthIn, "left") || sitsAtWallEnd(item, wallLengthIn, "right");
}

function sitsAtWallEnd(item: FlipStitchItem, wallLengthIn: number | null, end: FlipWallEnd): boolean {
  const left = finite(item.leftIn);
  const width = positive(item.widthIn);
  if (left == null || width == null) return false;
  if (end === "left") return left <= CORNER_ENDPOINT_TOLERANCE_IN;
  if (wallLengthIn == null) return false;
  return left + width >= wallLengthIn - CORNER_ENDPOINT_TOLERANCE_IN;
}

function cornerSkuToken(label: string): string | null {
  const match = label.toUpperCase().match(CORNER_SKU_RE);
  return match?.[1]?.replace(/-/g, "") ?? null;
}

function normalizeCornerLabel(label: string): string {
  return label.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function cornerItemsMatch(a: FlipStitchItem, b: FlipStitchItem): boolean {
  if (itemPlane(a.kind) !== itemPlane(b.kind)) return false;
  const classA = classifyFlipCornerBase(a);
  const classB = classifyFlipCornerBase(b);
  if (classA === "blind_corner" && classB === "blind_corner") return true;
  const skuA = cornerSkuToken(a.label);
  const skuB = cornerSkuToken(b.label);
  if (skuA && skuB) {
    return skuA === skuB || skuA.startsWith(skuB) || skuB.startsWith(skuA);
  }
  const labelA = normalizeCornerLabel(a.label);
  const labelB = normalizeCornerLabel(b.label);
  if (labelA && labelA === labelB) return true;
  const widthA = positive(a.widthIn);
  const widthB = positive(b.widthIn);
  if (widthA == null || widthB == null) return false;
  return Math.abs(widthA - widthB) <= CORNER_WIDTH_TOLERANCE_IN;
}

function resolvedWall<TWall extends FlipStitchWall>(wall: TWall): TWall & { kind: FlipWallKind } {
  return { ...wall, kind: resolveFlipWallKind(wall.kind, wall.label) };
}

function cabinetCount(items: readonly FlipStitchItem[]): number {
  return items.filter(
    (item) => item.kind === "base_cabinet" || item.kind === "wall_cabinet" || item.kind === "tall_cabinet",
  ).length;
}

export type FlipStitchOptions = {
  kitchenShape?: FlipKitchenShape | null;
  wallConnections?: readonly FlipWallConnection[] | null;
};

export function stitchFlipWallLayout<TWall extends FlipStitchWall>(
  walls: readonly TWall[],
  options?: FlipStitchOptions,
): FlipStitchedLayout<TWall> {
  const resolved = walls.map((wall) => ({
    ...resolvedWall(wall),
    items: wall.items.map((item) => ({ ...item })) as TWall["items"],
  }));
  const dropped = new Set<string>();
  const corners: Array<FlipSharedCorner<TWall["items"][number]>> = [];
  const graph = resolveFlipWallGraph({
    kitchenShape: options?.kitchenShape,
    wallConnections: options?.wallConnections,
    walls: resolved,
  });
  const wallById = new Map(resolved.map((wall) => [wall.id, wall]));

  for (const connection of graph.wallConnections) {
    const wallA = wallById.get(connection.fromWallId);
    const wallB = wallById.get(connection.toWallId);
    if (!wallA || !wallB) continue;
    if (wallA.kind === "island" || wallB.kind === "island") continue;
    if (isFlipNinetyDegreeCorner(connection.angleDeg)) {
      enforceGeometricBlindCornerRule({
        wall: {
          items: wallA.items as Array<TWall["items"][number] & { notes?: string | null }>,
          lengthIn: wallA.lengthIn,
          cornerEnd: connection.fromEnd,
        },
        otherWall: {
          items: wallB.items as Array<TWall["items"][number] & { notes?: string | null }>,
          lengthIn: wallB.lengthIn,
          cornerEnd: connection.toEnd,
        },
      });
    }

    const candidatesA = wallA.items
      .map((item, index) => ({ item, index }))
      .filter(
        ({ item, index }) =>
          !dropped.has(flipStitchItemKey(wallA.id, item, index)) &&
          isFlipCornerCabinetItem(item) &&
          sitsAtWallEnd(item, wallA.lengthIn, connection.fromEnd),
      );
    const candidatesB = wallB.items
      .map((item, index) => ({ item, index }))
      .filter(
        ({ item, index }) =>
          !dropped.has(flipStitchItemKey(wallB.id, item, index)) &&
          isFlipCornerCabinetItem(item) &&
          sitsAtWallEnd(item, wallB.lengthIn, connection.toEnd),
      );

    const usedB = new Set<number>();
    const sharedItems: FlipSharedCorner<TWall["items"][number]>["sharedItems"] = [];

    for (const candidateA of candidatesA) {
      const match = candidatesB.find(
        (candidateB) => !usedB.has(candidateB.index) && cornerItemsMatch(candidateA.item, candidateB.item),
      );
      if (!match) continue;
      usedB.add(match.index);

      const rankA = KEEP_WALL_RANK[wallA.kind];
      const rankB = KEEP_WALL_RANK[wallB.kind];
      const keepWall = rankA < rankB || (rankA === rankB && wallA.id <= wallB.id) ? wallA : wallB;
      const dropWall = keepWall === wallA ? wallB : wallA;
      const keepItem = keepWall === wallA ? candidateA.item : match.item;
      const dropItem = dropWall === wallA ? candidateA.item : match.item;
      const dropIndex = dropWall === wallA ? candidateA.index : match.index;
      dropped.add(flipStitchItemKey(dropWall.id, dropItem, dropIndex));
      sharedItems.push({
        keepWallId: keepWall.id,
        dropWallId: dropWall.id,
        keepItem,
        dropItem,
        returnDepthIn: flipCornerReturnDepthIn(keepItem.kind),
      });
    }

    if (sharedItems.length > 0) {
      corners.push({
        wallIds: [wallA.id, wallB.id],
        kinds: [wallA.kind, wallB.kind],
        labels: [wallA.label, wallB.label],
        angleDeg: connection.angleDeg,
        ends: [connection.fromEnd, connection.toEnd],
        sharedItems,
        returnDepthIn: { base: FLIP_CORNER_BASE_RETURN_IN, upper: FLIP_CORNER_UPPER_RETURN_IN },
      });
    }
  }

  const stitchedWalls = resolved.map((wall) => ({
    ...wall,
    items: wall.items.filter((item, index) => !dropped.has(flipStitchItemKey(wall.id, item, index))) as TWall["items"],
  }));

  const islands: FlipStitchedIsland[] = resolved
    .filter((wall) => wall.kind === "island")
    .map((wall) => ({
      wallId: wall.id,
      label: wall.label,
      lengthIn: wall.lengthIn,
      standalone: true as const,
      aisleClearanceIn: FLIP_ISLAND_AISLE_CLEARANCE_IN,
    }));

  return {
    walls: stitchedWalls,
    corners,
    islands,
    droppedItemKeys: Array.from(dropped),
    uniqueCabinetCount: stitchedWalls.reduce((sum, wall) => sum + cabinetCount(wall.items), 0),
  };
}

export function stitchFlipWallItems<TWall extends FlipStitchWall>(
  walls: readonly TWall[],
  options?: FlipStitchOptions,
): Array<TWall & { kind: FlipWallKind }> {
  return stitchFlipWallLayout(walls, options).walls;
}

export { sitsAtWallEndpoint };
