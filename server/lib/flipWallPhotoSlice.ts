/**
 * Automatic wide-photo slicing and stitching for Flip wall detection.
 *
 * Long wall runs and panoramic photos are split into overlapping horizontal
 * segments (called sequentially, never all at once), then mapped back into one
 * continuous wall in full-photo 0..1 coordinates.
 *
 * Each slice has an "owned" wall section: the 6-ft subarray it is responsible
 * for. The crop extends into the overlap at the seams as context only. Items
 * whose horizontal centers fall outside a slice's owned section are discarded
 * so detections cannot bleed into a neighbouring subarray. Narrower single-wall
 * photos skip slicing.
 */

import sharp from "sharp";
import type { FlipDetectionAiResult } from "./flipWallDetection";

export const FLIP_WIDE_PHOTO_ASPECT_RATIO = 1.55;
export const FLIP_PANORAMA_ASPECT_RATIO = 2.0;
export const FLIP_WIDE_WALL_LENGTH_IN = 96;
export const FLIP_LONG_WALL_LENGTH_IN = 108;
export const FLIP_SLICE_OVERLAP_RATIO = 0.14;
export const FLIP_MAX_WALL_SLICES = 6;
export const FLIP_SLICE_TARGET_LENGTH_IN = 72;
/**
 * Below this width a crop has too few pixels to add detail. Slicing a small
 * photo only gave each piece its own guess at scale, so the same wall came back
 * 161 in on one run and 223 in on the next.
 */
export const FLIP_SLICE_MIN_PHOTO_WIDTH_PX = 900;

export type FlipPhotoSlicePlan = {
  index: number;
  count: number;
  startX: number;
  endX: number;
  width: number;
  overlapRatio: number;
  /** Full-photo normalized x-range this slice is responsible for. */
  ownedStartX: number;
  ownedEndX: number;
};

export type FlipSlicedDetection = {
  slice: FlipPhotoSlicePlan;
  detection: FlipDetectionAiResult;
};

type FlipAiItem = FlipDetectionAiResult["items"][number];
type FlipAiFront = FlipAiItem["fronts"][number];
type FlipAiFiducial = NonNullable<FlipDetectionAiResult["fiducials"]>[number];
type FlipAiAdjacentWall = NonNullable<FlipDetectionAiResult["adjacentWalls"]>[number];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function decodeFlipImageDataUrl(imageDataUrl: string): Buffer | null {
  const match = imageDataUrl.match(/^data:[^;]+;base64,([\s\S]+)$/);
  if (!match?.[1]) return null;
  try {
    const buffer = Buffer.from(match[1], "base64");
    return buffer.length > 0 ? buffer : null;
  } catch {
    return null;
  }
}

export async function readFlipImageSize(
  imageDataUrl: string,
): Promise<{ width: number; height: number; buffer: Buffer } | null> {
  const buffer = decodeFlipImageDataUrl(imageDataUrl);
  if (!buffer) return null;
  try {
    const metadata = await sharp(buffer, { failOn: "none" }).metadata();
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (width < 8 || height < 8) return null;
    return { width, height, buffer };
  } catch {
    return null;
  }
}

export function flipPhotoAspectRatio(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 1;
  return width / height;
}

export function shouldSliceFlipWallPhoto(input: {
  width: number;
  height: number;
  wallLengthIn?: number | null;
}): boolean {
  const aspect = flipPhotoAspectRatio(input.width, input.height);
  const wallLengthIn =
    input.wallLengthIn != null && Number.isFinite(input.wallLengthIn) && input.wallLengthIn > 0
      ? input.wallLengthIn
      : null;
  if (aspect < FLIP_PANORAMA_ASPECT_RATIO && input.width < FLIP_SLICE_MIN_PHOTO_WIDTH_PX) return false;
  if (wallLengthIn != null && wallLengthIn > FLIP_LONG_WALL_LENGTH_IN) return true;
  if (
    wallLengthIn != null &&
    wallLengthIn > FLIP_WIDE_WALL_LENGTH_IN &&
    aspect >= FLIP_WIDE_PHOTO_ASPECT_RATIO
  ) {
    return true;
  }
  return aspect >= FLIP_PANORAMA_ASPECT_RATIO;
}

export function flipWallSliceCount(input: {
  width: number;
  height: number;
  wallLengthIn?: number | null;
}): number {
  if (!shouldSliceFlipWallPhoto(input)) return 1;
  const aspect = flipPhotoAspectRatio(input.width, input.height);
  const wallLengthIn =
    input.wallLengthIn != null && Number.isFinite(input.wallLengthIn) && input.wallLengthIn > 0
      ? input.wallLengthIn
      : aspect * FLIP_SLICE_TARGET_LENGTH_IN;
  return Math.min(
    FLIP_MAX_WALL_SLICES,
    Math.max(2, Math.ceil(wallLengthIn / FLIP_SLICE_TARGET_LENGTH_IN)),
  );
}

export function planFlipWallPhotoSlices(input: {
  width: number;
  height: number;
  wallLengthIn?: number | null;
  overlapRatio?: number;
}): FlipPhotoSlicePlan[] {
  const count = Math.min(FLIP_MAX_WALL_SLICES, Math.max(1, flipWallSliceCount(input)));
  if (count <= 1) {
    return [
      {
        index: 0,
        count: 1,
        startX: 0,
        endX: 1,
        width: 1,
        overlapRatio: 0,
        ownedStartX: 0,
        ownedEndX: 1,
      },
    ];
  }
  const overlapRatio = Math.min(
    0.2,
    Math.max(0.12, input.overlapRatio ?? FLIP_SLICE_OVERLAP_RATIO),
  );
  const sliceWidth = (1 + overlapRatio * (count - 1)) / count;
  const stride = sliceWidth - overlapRatio;
  return Array.from({ length: count }, (_, index) => {
    const startX = index === count - 1 ? Math.max(0, 1 - sliceWidth) : index * stride;
    const endX = index === count - 1 ? 1 : Math.min(1, startX + sliceWidth);
    return {
      index,
      count,
      startX,
      endX,
      width: endX - startX,
      overlapRatio,
      ownedStartX: Math.min(1, Math.max(0, index / count)),
      ownedEndX: Math.min(1, Math.max(0, (index + 1) / count)),
    };
  });
}

/**
 * Convert a slice's owned subarray into crop-local 0..1 coordinates. The model
 * sees the whole crop (owned section plus seam context); this is the band it may
 * report primary items from.
 */
export function flipSliceOwnedLocalRange(slice: FlipPhotoSlicePlan): {
  startX: number;
  endX: number;
} {
  const ownedStartX =
    Number.isFinite(slice.ownedStartX) && slice.ownedStartX >= 0
      ? slice.ownedStartX
      : slice.count > 0
        ? slice.index / slice.count
        : 0;
  const ownedEndX =
    Number.isFinite(slice.ownedEndX) && slice.ownedEndX <= 1
      ? slice.ownedEndX
      : slice.count > 0
        ? (slice.index + 1) / slice.count
        : 1;
  const width = slice.width > 1e-6 ? slice.width : 1;
  return {
    startX: clamp01((ownedStartX - slice.startX) / width),
    endX: clamp01((ownedEndX - slice.startX) / width),
  };
}

export async function sliceFlipWallPhoto(
  buffer: Buffer,
  slices: readonly FlipPhotoSlicePlan[],
): Promise<Array<FlipPhotoSlicePlan & { dataUrl: string; pixelWidth: number; pixelHeight: number }>> {
  const image = sharp(buffer, { failOn: "none" }).rotate();
  const metadata = await image.metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width < 8 || height < 8) {
    throw new Error("The wall photo has no readable dimensions.");
  }
  const format = metadata.format === "png" ? "png" : "jpeg";
  const cropped = [];
  for (const slice of slices) {
    const left = Math.max(0, Math.min(width - 1, Math.round(slice.startX * width)));
    const right = Math.max(left + 1, Math.min(width, Math.round(slice.endX * width)));
    const extractWidth = right - left;
    const pipeline = sharp(buffer, { failOn: "none" })
      .rotate()
      .extract({ left, top: 0, width: extractWidth, height });
    const data =
      format === "png"
        ? await pipeline.png().toBuffer()
        : await pipeline.jpeg({ quality: 86 }).toBuffer();
    cropped.push({
      ...slice,
      dataUrl: `data:image/${format === "png" ? "png" : "jpeg"};base64,${data.toString("base64")}`,
      pixelWidth: extractWidth,
      pixelHeight: height,
    });
  }
  return cropped;
}

export function mapSliceXToFullPhoto(localX: number, slice: FlipPhotoSlicePlan): number {
  return clamp01(slice.startX + clamp01(localX) * slice.width);
}

export function mapSliceBboxToFullPhoto(
  bbox: readonly number[],
  slice: FlipPhotoSlicePlan,
): [number, number, number, number] {
  const x = finite(bbox[0]) ?? 0;
  const y = finite(bbox[1]) ?? 0;
  const width = Math.max(0, finite(bbox[2]) ?? 0);
  const height = Math.max(0, finite(bbox[3]) ?? 0);
  const fullX = mapSliceXToFullPhoto(x, slice);
  const fullRight = mapSliceXToFullPhoto(x + width, slice);
  return [fullX, clamp01(y), Math.max(0, fullRight - fullX), Math.max(0, height)];
}

/**
 * True when an AI bounding box belongs to this slice's owned wall section.
 * The assignment is made by the box's horizontal center, so an item that sits
 * on a seam is owned by exactly one subarray — never both.
 */
export function isFlipDetectionOwnedBySlice(
  item: { bbox: readonly number[] },
  slice: FlipPhotoSlicePlan,
): boolean {
  const centerX = bboxCenterX(item.bbox);
  const fullCenterX = mapSliceXToFullPhoto(centerX, slice);
  const ownedStartX =
    Number.isFinite(slice.ownedStartX) && slice.ownedStartX >= 0
      ? slice.ownedStartX
      : slice.count > 0
        ? slice.index / slice.count
        : 0;
  const ownedEndX =
    Number.isFinite(slice.ownedEndX) && slice.ownedEndX <= 1
      ? slice.ownedEndX
      : slice.count > 0
        ? (slice.index + 1) / slice.count
        : 1;
  return fullCenterX >= ownedStartX - 1e-6 && fullCenterX <= ownedEndX + 1e-6;
}

export function mapSliceCornersToFullPhoto(
  corners: readonly (readonly number[])[],
  slice: FlipPhotoSlicePlan,
): number[][] {
  return corners.map((point) => [
    mapSliceXToFullPhoto(finite(point[0]) ?? 0, slice),
    clamp01(finite(point[1]) ?? 0),
  ]);
}

function bboxCenterX(bbox: readonly number[]): number {
  return (finite(bbox[0]) ?? 0) + Math.max(0, finite(bbox[2]) ?? 0) / 2;
}

function bboxRight(bbox: readonly number[]): number {
  return (finite(bbox[0]) ?? 0) + Math.max(0, finite(bbox[2]) ?? 0);
}

function horizontalOverlapRatio(a: readonly number[], b: readonly number[]): number {
  const left = Math.max(finite(a[0]) ?? 0, finite(b[0]) ?? 0);
  const right = Math.min(bboxRight(a), bboxRight(b));
  const overlap = Math.max(0, right - left);
  const smaller = Math.min(Math.max(0, finite(a[2]) ?? 0), Math.max(0, finite(b[2]) ?? 0));
  return smaller > 1e-6 ? overlap / smaller : 0;
}

function verticalOverlapRatio(a: readonly number[], b: readonly number[]): number {
  const top = Math.max(finite(a[1]) ?? 0, finite(b[1]) ?? 0);
  const bottom = Math.min(
    (finite(a[1]) ?? 0) + Math.max(0, finite(a[3]) ?? 0),
    (finite(b[1]) ?? 0) + Math.max(0, finite(b[3]) ?? 0),
  );
  const overlap = Math.max(0, bottom - top);
  const smaller = Math.min(Math.max(0, finite(a[3]) ?? 0), Math.max(0, finite(b[3]) ?? 0));
  return smaller > 1e-6 ? overlap / smaller : 0;
}

function bboxIou(a: readonly number[], b: readonly number[]): number {
  const left = Math.max(finite(a[0]) ?? 0, finite(b[0]) ?? 0);
  const right = Math.min(bboxRight(a), bboxRight(b));
  const top = Math.max(finite(a[1]) ?? 0, finite(b[1]) ?? 0);
  const bottom = Math.min(
    (finite(a[1]) ?? 0) + Math.max(0, finite(a[3]) ?? 0),
    (finite(b[1]) ?? 0) + Math.max(0, finite(b[3]) ?? 0),
  );
  const overlap = Math.max(0, right - left) * Math.max(0, bottom - top);
  const areaA = Math.max(0, finite(a[2]) ?? 0) * Math.max(0, finite(a[3]) ?? 0);
  const areaB = Math.max(0, finite(b[2]) ?? 0) * Math.max(0, finite(b[3]) ?? 0);
  const union = areaA + areaB - overlap;
  return union > 1e-9 ? overlap / union : 0;
}

function sameDetectionKind(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function flipSliceDetectionsOverlap(
  a: { kind: string; bbox: readonly number[] },
  b: { kind: string; bbox: readonly number[] },
): boolean {
  if (!sameDetectionKind(a.kind, b.kind) && !(isCabinetKind(a.kind) && isCabinetKind(b.kind))) {
    return false;
  }
  if (bboxIou(a.bbox, b.bbox) >= 0.35) return true;
  return horizontalOverlapRatio(a.bbox, b.bbox) >= 0.5 && verticalOverlapRatio(a.bbox, b.bbox) >= 0.4;
}

function isCabinetKind(kind: string): boolean {
  return kind === "base_cabinet" || kind === "wall_cabinet" || kind === "tall_cabinet";
}

function distanceFromSliceEdge(fullCenterX: number, slice: FlipPhotoSlicePlan): number {
  return Math.min(fullCenterX - slice.startX, slice.endX - fullCenterX);
}

function preferDetection<T extends { confidence: number; bbox: readonly number[]; slice: FlipPhotoSlicePlan }>(
  current: T,
  candidate: T,
): T {
  const currentEdge = distanceFromSliceEdge(bboxCenterX(current.bbox), current.slice);
  const candidateEdge = distanceFromSliceEdge(bboxCenterX(candidate.bbox), candidate.slice);
  if (Math.abs(candidateEdge - currentEdge) > 0.01) {
    return candidateEdge > currentEdge ? candidate : current;
  }
  if (candidate.confidence !== current.confidence) {
    return candidate.confidence > current.confidence ? candidate : current;
  }
  return current;
}

function mapFronts(fronts: readonly FlipAiFront[], slice: FlipPhotoSlicePlan): FlipAiFront[] {
  return fronts.map((front) => ({
    ...front,
    bbox: mapSliceBboxToFullPhoto(front.bbox, slice),
  }));
}

function mapItem(item: FlipAiItem, slice: FlipPhotoSlicePlan): FlipAiItem {
  return {
    ...item,
    bbox: mapSliceBboxToFullPhoto(item.bbox, slice),
    fronts: mapFronts(item.fronts ?? [], slice),
  };
}

function remapItemInches(
  item: FlipAiItem,
  wallLeft: number,
  wallRight: number,
  wallLengthIn: number,
): FlipAiItem {
  const span = Math.max(1e-6, wallRight - wallLeft);
  const left = clamp01(((finite(item.bbox[0]) ?? 0) - wallLeft) / span);
  const width = Math.max(0, (finite(item.bbox[2]) ?? 0) / span);
  return {
    ...item,
    leftIn: Math.round(left * wallLengthIn * 1000) / 1000,
    widthIn: Math.round(width * wallLengthIn * 1000) / 1000,
  };
}

function stitchWallCorners(segments: readonly FlipSlicedDetection[]): number[][] {
  const mapped = segments.map((segment) => ({
    slice: segment.slice,
    corners: mapSliceCornersToFullPhoto(segment.detection.wall.corners ?? [], segment.slice),
  }));
  const first = mapped[0];
  const last = mapped[mapped.length - 1];
  if (!first || !last || first.corners.length !== 4 || last.corners.length !== 4) {
    return [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
  }
  return [first.corners[0]!, last.corners[1]!, last.corners[2]!, first.corners[3]!];
}

function uniqueSliceFraction(slice: FlipPhotoSlicePlan, slices: readonly FlipPhotoSlicePlan[]): number {
  if (slices.length <= 1) return 1;
  let uniqueStart = slice.startX;
  let uniqueEnd = slice.endX;
  const previous = slices[slice.index - 1];
  const next = slices[slice.index + 1];
  if (previous) uniqueStart = Math.max(uniqueStart, (previous.endX + slice.startX) / 2);
  if (next) uniqueEnd = Math.min(uniqueEnd, (slice.endX + next.startX) / 2);
  const uniqueWidth = Math.max(0, uniqueEnd - uniqueStart);
  return slice.width > 1e-6 ? uniqueWidth / slice.width : 1;
}

export function combineFlipSliceWallLengthIn(
  segments: readonly FlipSlicedDetection[],
  suppliedWallLengthIn?: number | null,
): number | null {
  if (suppliedWallLengthIn != null && Number.isFinite(suppliedWallLengthIn) && suppliedWallLengthIn > 0) {
    return suppliedWallLengthIn;
  }
  const slices = segments.map((segment) => segment.slice);
  let total = 0;
  let found = false;
  for (const segment of segments) {
    const estimate = finite(segment.detection.wall.estimatedWallLengthIn);
    if (estimate == null || estimate <= 0) continue;
    found = true;
    total += estimate * uniqueSliceFraction(segment.slice, slices);
  }
  return found && total > 0 ? total : null;
}

function stitchItems(segments: readonly FlipSlicedDetection[]): FlipAiItem[] {
  const mapped = segments.flatMap((segment) =>
    (segment.detection.items ?? []).map((item) => ({
      item: mapItem(item, segment.slice),
      slice: segment.slice,
      confidence: finite(item.confidence) ?? 0,
      bbox: mapSliceBboxToFullPhoto(item.bbox, segment.slice),
      kind: item.kind,
    })),
  );
  const kept: typeof mapped = [];
  for (const candidate of mapped) {
    const duplicateIndex = kept.findIndex((existing) =>
      flipSliceDetectionsOverlap(
        { kind: existing.kind, bbox: existing.bbox },
        { kind: candidate.kind, bbox: candidate.bbox },
      ),
    );
    if (duplicateIndex < 0) {
      kept.push(candidate);
      continue;
    }
    kept[duplicateIndex] = preferDetection(kept[duplicateIndex]!, candidate);
  }
  return kept
    .map((entry) => entry.item)
    .sort((a, b) => (finite(a.bbox[0]) ?? 0) - (finite(b.bbox[0]) ?? 0) || (finite(a.bbox[1]) ?? 0) - (finite(b.bbox[1]) ?? 0));
}

function stitchFiducials(segments: readonly FlipSlicedDetection[]): FlipAiFiducial[] {
  const mapped = segments.flatMap((segment) =>
    (segment.detection.fiducials ?? []).map((fiducial) => ({
      item: {
        ...fiducial,
        bbox: mapSliceBboxToFullPhoto(fiducial.bbox, segment.slice),
      },
      slice: segment.slice,
      confidence: finite(fiducial.confidence) ?? 0,
      bbox: mapSliceBboxToFullPhoto(fiducial.bbox, segment.slice),
      kind: fiducial.kind,
    })),
  );
  const kept: typeof mapped = [];
  for (const candidate of mapped) {
    const duplicateIndex = kept.findIndex((existing) =>
      flipSliceDetectionsOverlap(
        { kind: existing.kind, bbox: existing.bbox },
        { kind: candidate.kind, bbox: candidate.bbox },
      ),
    );
    if (duplicateIndex < 0) {
      kept.push(candidate);
      continue;
    }
    kept[duplicateIndex] = preferDetection(kept[duplicateIndex]!, candidate);
  }
  return kept
    .map((entry) => entry.item)
    .sort((a, b) => (finite(a.bbox[0]) ?? 0) - (finite(b.bbox[0]) ?? 0));
}

function stitchAdjacentWalls(segments: readonly FlipSlicedDetection[]): FlipAiAdjacentWall[] {
  const bySide = new Map<"left" | "right", { wall: FlipAiAdjacentWall; slice: FlipPhotoSlicePlan }>();
  for (const segment of segments) {
    for (const adjacent of segment.detection.adjacentWalls ?? []) {
      const side = adjacent.side === "left" ? "left" : "right";
      const mapped: FlipAiAdjacentWall = {
        ...adjacent,
        side,
        corners: mapSliceCornersToFullPhoto(adjacent.corners ?? [], segment.slice),
        items: (adjacent.items ?? []).map((item) => mapItem(item, segment.slice)),
      };
      const existing = bySide.get(side);
      if (!existing) {
        bySide.set(side, { wall: mapped, slice: segment.slice });
        continue;
      }
      const preferNew =
        side === "left" ? segment.slice.index < existing.slice.index : segment.slice.index > existing.slice.index;
      const confidenceBetter = (finite(adjacent.wallConfidence) ?? 0) > (finite(existing.wall.wallConfidence) ?? 0);
      if (preferNew || confidenceBetter) {
        bySide.set(side, { wall: mapped, slice: segment.slice });
      }
    }
  }
  return (["left", "right"] as const)
    .map((side) => bySide.get(side)?.wall)
    .filter((wall): wall is FlipAiAdjacentWall => wall != null);
}

function stitchCameraFields(segments: readonly FlipSlicedDetection[]): Pick<
  FlipDetectionAiResult,
  "cameraAngle" | "isAngleShot" | "angleShotReason"
> {
  const angled = segments.find(
    (segment) => segment.detection.isAngleShot === true || segment.detection.cameraAngle === "angled",
  );
  if (angled) {
    return {
      cameraAngle: "angled",
      isAngleShot: true,
      angleShotReason: angled.detection.angleShotReason || "A sliced segment reported an oblique primary wall",
    };
  }
  const slight = segments.find((segment) => segment.detection.cameraAngle === "slight_angle");
  if (slight) {
    return {
      cameraAngle: "slight_angle",
      isAngleShot: false,
      angleShotReason: slight.detection.angleShotReason || "",
    };
  }
  return { cameraAngle: "straight_on", isAngleShot: false, angleShotReason: "" };
}

export function stitchFlipWallSegmentDetections(
  segments: readonly FlipSlicedDetection[],
  options?: { wallLengthIn?: number | null },
): FlipDetectionAiResult {
  if (segments.length === 0) {
    throw new Error("No sliced wall detections were available to stitch.");
  }
  if (segments.length === 1) return segments[0]!.detection;

  const ordered = [...segments].sort((a, b) => a.slice.index - b.slice.index);
  let droppedForOwnership = 0;
  const ownedSegments = ordered.map((segment) => ({
    ...segment,
    detection: {
      ...segment.detection,
      items: (segment.detection.items ?? []).filter((item) => {
        if (isFlipDetectionOwnedBySlice(item, segment.slice)) return true;
        droppedForOwnership += 1;
        return false;
      }),
    },
  }));
  const corners = stitchWallCorners(ordered);
  const wallLeft = Math.min(corners[0]?.[0] ?? 0, corners[3]?.[0] ?? 0);
  const wallRight = Math.max(corners[1]?.[0] ?? 1, corners[2]?.[0] ?? 1);
  const estimatedWallLengthIn = combineFlipSliceWallLengthIn(ordered, options?.wallLengthIn);
  const items = stitchItems(ownedSegments).map((item) =>
    estimatedWallLengthIn != null
      ? remapItemInches(item, wallLeft, wallRight, estimatedWallLengthIn)
      : item,
  );
  const notes = [
    `Wide photo auto-sliced into ${ordered.length} overlapping segments, processed sequentially; each segment keeps only items centered in its own six-foot wall section.`,
    ...(droppedForOwnership > 0
      ? [`Dropped ${droppedForOwnership} detection(s) outside their owned six-foot wall section.`]
      : []),
    ...ordered.flatMap((segment) => segment.detection.wall.notes ?? []),
  ]
    .map((note) => note.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 12);
  const wallConfidence =
    ordered.reduce((sum, segment) => sum + (finite(segment.detection.wall.wallConfidence) ?? 0), 0) /
    ordered.length;
  const ceilingHeightIn =
    ordered
      .map((segment) => finite(segment.detection.wall.ceilingHeightIn))
      .find((value) => value != null && value > 0) ?? 96;
  const ceilingConfidence =
    ordered.reduce((sum, segment) => sum + (finite(segment.detection.wall.ceilingConfidence) ?? 0), 0) /
    ordered.length;

  return {
    wall: {
      corners,
      ceilingHeightIn,
      ceilingConfidence,
      wallConfidence,
      notes,
      estimatedWallLengthIn: estimatedWallLengthIn ?? undefined,
    },
    items,
    fiducials: stitchFiducials(ordered),
    adjacentWalls: stitchAdjacentWalls(ordered),
    ...stitchCameraFields(ordered),
  };
}

export function segmentWallLengthIn(
  fullWallLengthIn: number | null | undefined,
  slice: FlipPhotoSlicePlan,
): number | undefined {
  if (fullWallLengthIn == null || !Number.isFinite(fullWallLengthIn) || fullWallLengthIn <= 0) {
    return undefined;
  }
  return Math.max(24, Math.round(fullWallLengthIn * slice.width * 2) / 2);
}
