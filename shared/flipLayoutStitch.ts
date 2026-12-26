/**
 * Stitch Flip wall elevations into one kitchen: join adjacent 90° perimeter
 * corners, count a shared corner cabinet once, and keep islands free-standing.
 */

import {
  FLIP_BLIND_CORNER_RETURN_LEG_IN,
  classifyFlipCornerBase,
  deduceBlindCornerFromApplianceDistance,
  deduceCornerBaseWidthFromUppers,
  enforceGeometricBlindCornerRule,
  findFlipCornerBaseCabinet,
  isFlipBlindCornerItem,
  isFlipEasyReachOrLazySusanItem,
  nearestFlipApplianceDistanceFromCornerIn,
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
export const FLIP_SUPPORTED_CORNER_ANGLES = [45, 90, 135] as const;
export type FlipCornerAngleKind = "acute45" | "right90" | "obtuse135";
const CORNER_ANGLE_TOLERANCE_DEG = 15;
const STITCH_DEFAULT_BASE_HEIGHT_IN = 34.5;
const CORNER_BLIND_RETURN_CLEARANCE_IN = FLIP_BLIND_CORNER_RETURN_LEG_IN;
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

export function resolveFlipCornerAngleKind(
  angleDeg: number | null | undefined,
): FlipCornerAngleKind | null {
  if (angleDeg == null || !Number.isFinite(angleDeg)) return "right90";
  const angle = Number(angleDeg);
  if (Math.abs(angle - 45) <= CORNER_ANGLE_TOLERANCE_DEG) return "acute45";
  if (Math.abs(angle - 90) <= CORNER_ANGLE_TOLERANCE_DEG) return "right90";
  if (Math.abs(angle - 135) <= CORNER_ANGLE_TOLERANCE_DEG) return "obtuse135";
  return null;
}

function cornerAngleDegrees(kind: FlipCornerAngleKind): 45 | 90 | 135 {
  if (kind === "acute45") return 45;
  if (kind === "obtuse135") return 135;
  return 90;
}

const BASE_PLANE_BLOCKING_KINDS = new Set([
  "base_cabinet",
  "tall_cabinet",
  "base_filler",
  "end_panel",
  "range",
  "refrigerator",
  "dishwasher",
  "door_opening",
]);

function cornerZoneIsFree(wall: FlipStitchWall, end: FlipWallEnd, widthIn: number): boolean {
  const lengthIn = positive(wall.lengthIn);
  if (lengthIn == null || widthIn <= 0 || widthIn > lengthIn) return false;
  const zoneStart = end === "left" ? 0 : lengthIn - widthIn;
  const zoneEnd = end === "left" ? widthIn : lengthIn;
  return !wall.items.some((item) => {
    if (!BASE_PLANE_BLOCKING_KINDS.has(item.kind)) return false;
    const left = finite(item.leftIn);
    const itemWidth = positive(item.widthIn);
    if (left == null || itemWidth == null) return false;
    const overlap = Math.min(left + itemWidth, zoneEnd) - Math.max(left, zoneStart);
    return overlap > 1; // Photo edges can be off by a fraction of an inch.
  });
}

function cornerBaseWidthForJoint(
  wallA: FlipStitchWall,
  endA: FlipWallEnd,
  wallB: FlipStitchWall,
  endB: FlipWallEnd,
): 33 | 36 {
  const deduced = [
    deduceCornerBaseWidthFromUppers(wallA.items, wallA.lengthIn, endA),
    deduceCornerBaseWidthFromUppers(wallB.items, wallB.lengthIn, endB),
  ].filter((width): width is 33 | 36 => width != null);
  return deduced.includes(33) ? 33 : 36;
}

function blindCornerAtJoint(
  wallA: FlipStitchWall,
  endA: FlipWallEnd,
  wallB: FlipStitchWall,
  endB: FlipWallEnd,
): boolean {
  const distances = [
    nearestFlipApplianceDistanceFromCornerIn({ items: wallA.items, lengthIn: wallA.lengthIn, cornerEnd: endA }),
    nearestFlipApplianceDistanceFromCornerIn({ items: wallB.items, lengthIn: wallB.lengthIn, cornerEnd: endB }),
  ].filter((distance): distance is number => distance != null);
  if (distances.length === 0) return false;
  return deduceBlindCornerFromApplianceDistance(Math.min(...distances));
}

function makeInjectedCornerBase(
  wall: FlipStitchWall,
  end: FlipWallEnd,
  widthIn: 33 | 36,
  label: string,
  angleKind: FlipCornerAngleKind,
  baseHeightIn: number,
): FlipStitchItem {
  const lengthIn = positive(wall.lengthIn) ?? 0;
  return {
    kind: "base_cabinet",
    label,
    leftIn: end === "left" ? 0 : Math.max(0, lengthIn - widthIn),
    widthIn,
    heightIn: baseHeightIn,
    bottomIn: 0,
    notes: `Catalog-standard ${label} corner base inserted for the ${cornerAngleDegrees(angleKind)} degree wall joint because no corner base was present.`,
  };
}

function addStitchItem(wall: FlipStitchWall, item: FlipStitchItem): void {
  const mutable = wall as unknown as { items: FlipStitchItem[] };
  mutable.items = [...mutable.items, item];
}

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
  /** Floor-standing base height used only for an injected corner base. */
  baseHeightIn?: number | null;
};

export function stitchFlipWallLayout<TWall extends FlipStitchWall>(
  walls: readonly TWall[],
  options?: FlipStitchOptions,
): FlipStitchedLayout<TWall> {
  const baseHeightIn = positive(options?.baseHeightIn) ?? STITCH_DEFAULT_BASE_HEIGHT_IN;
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
    const angleKind = resolveFlipCornerAngleKind(connection.angleDeg);
    if (!angleKind) continue;
    if (angleKind === "right90") {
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

    const injectedCornerItems = new Set<object>();
    let injectedKeepWallId: number | null = null;

    // Stop each run at the corner. If neither leg has a corner base, insert a
    // standard catalog corner base when one leg has full face clearance and the
    // other has enough return clearance. We place the cabinet on the full-face
    // leg and add a matching stub on the return leg so the existing stitch below
    // deduplicates it, records the shared corner, and keeps the full-face leg.
    const hasCornerBase =
      findFlipCornerBaseCabinet(wallA.items, wallA.lengthIn, connection.fromEnd) != null ||
      findFlipCornerBaseCabinet(wallB.items, wallB.lengthIn, connection.toEnd) != null;
    if (!hasCornerBase) {
      const preferredWidthIn = cornerBaseWidthForJoint(wallA, connection.fromEnd, wallB, connection.toEnd);
      const bothLegsClear = (width: number) =>
        cornerZoneIsFree(wallA, connection.fromEnd, width) && cornerZoneIsFree(wallB, connection.toEnd, width);
      const widthIn = !bothLegsClear(preferredWidthIn) && bothLegsClear(33) ? 33 : preferredWidthIn;
      const blind =
        angleKind === "acute45" ||
        blindCornerAtJoint(wallA, connection.fromEnd, wallB, connection.toEnd);
      const returnClearanceIn = blind
        ? CORNER_BLIND_RETURN_CLEARANCE_IN
        : widthIn; // An easy reach runs its full width along both walls.
      const canKeepA =
        cornerZoneIsFree(wallA, connection.fromEnd, widthIn) &&
        cornerZoneIsFree(wallB, connection.toEnd, returnClearanceIn);
      const canKeepB =
        cornerZoneIsFree(wallB, connection.toEnd, widthIn) &&
        cornerZoneIsFree(wallA, connection.fromEnd, returnClearanceIn);
      if (canKeepA || canKeepB) {
        const prefersA =
          KEEP_WALL_RANK[wallA.kind] < KEEP_WALL_RANK[wallB.kind] ||
          (KEEP_WALL_RANK[wallA.kind] === KEEP_WALL_RANK[wallB.kind] && wallA.id <= wallB.id);
        const keepWallId =
          canKeepA && canKeepB ? (prefersA ? wallA.id : wallB.id) : canKeepA ? wallA.id : wallB.id;
        const label = `${blind ? "BBC" : "ERB"}${widthIn}`;
        const injectedA = makeInjectedCornerBase(
          wallA,
          connection.fromEnd,
          widthIn,
          label,
          angleKind,
          baseHeightIn,
        );
        const injectedB = makeInjectedCornerBase(
          wallB,
          connection.toEnd,
          widthIn,
          label,
          angleKind,
          baseHeightIn,
        );
        addStitchItem(wallA, injectedA);
        addStitchItem(wallB, injectedB);
        injectedCornerItems.add(injectedA);
        injectedCornerItems.add(injectedB);
        injectedKeepWallId = keepWallId;
      }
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

    // A plain 33 or 36 in base in a 90 degree corner is the corner cabinet. Name it
    // an easy reach when both walls are clear for its full width.
    if (angleKind === "right90") {
      for (const [wall, end, other, otherEnd] of [
        [wallA, connection.fromEnd, wallB, connection.toEnd],
        [wallB, connection.toEnd, wallA, connection.fromEnd],
      ] as const) {
        const corner = findFlipCornerBaseCabinet(wall.items, wall.lengthIn, end);
        const width = positive(corner?.widthIn);
        if (!corner || width == null || classifyFlipCornerBase(corner) !== "base" || /sink/i.test(corner.label)) continue;
        const size = [33, 36].find((standard) => Math.abs(standard - width) <= 1.1);
        if (size == null || findFlipCornerBaseCabinet(other.items, other.lengthIn, otherEnd)) continue;
        if (cornerZoneIsFree(other, otherEnd, size)) corner.label = `ERB${size}`;
      }
    }

    // An easy reach or lazy Susan needs its full width on both walls. If the other
    // wall is occupied there, only a blind corner fits.
    if (angleKind === "right90") {
      for (const [wall, end, other, otherEnd, candidates] of [
        [wallA, connection.fromEnd, wallB, connection.toEnd, candidatesB],
        [wallB, connection.toEnd, wallA, connection.fromEnd, candidatesA],
      ] as const) {
        const corner = findFlipCornerBaseCabinet(wall.items, wall.lengthIn, end);
        const width = positive(corner?.widthIn);
        if (!corner || width == null || !isFlipEasyReachOrLazySusanItem(corner)) continue;
        if (candidates.some(({ item }) => itemPlane(item.kind) === "base")) continue;
        if (!cornerZoneIsFree(other, otherEnd, width)) corner.label = `BBC${Math.round(width)}`;
      }
    }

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
      const forceKeep =
        injectedKeepWallId != null &&
        injectedCornerItems.has(candidateA.item) &&
        injectedCornerItems.has(match.item);
      const keepWall = forceKeep
        ? wallA.id === injectedKeepWallId
          ? wallA
          : wallB
        : rankA < rankB || (rankA === rankB && wallA.id <= wallB.id)
          ? wallA
          : wallB;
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
