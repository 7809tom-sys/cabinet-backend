/**
 * Flip My Kitchen: shared Phase 1 rules.
 *
 * The server is the authority for access and tape confirmation. These helpers
 * keep the same switch math and inch parsing in the admin UI, the customer
 * check screen and the server so a tester cannot see a different answer from
 * the one the API enforces.
 */

export const FLIP_FEATURE_STATES = ["off", "test", "on"] as const;
export type FlipFeatureState = (typeof FLIP_FEATURE_STATES)[number];

export const FLIP_WALL_KINDS = [
  "back",
  "right",
  "front",
  "left",
  "island",
  "peninsula",
  "other",
] as const;
export type FlipWallKind = (typeof FLIP_WALL_KINDS)[number];

/** Perimeter kinds that can meet at a 90° room corner. */
export const FLIP_PERIMETER_WALL_KINDS = ["back", "front", "left", "right"] as const;
export type FlipPerimeterWallKind = (typeof FLIP_PERIMETER_WALL_KINDS)[number];

/**
 * Values already stored in the original `flip_walls.kind` ENUM. Island and
 * peninsula were historically saved as `right` or `other` with a matching label.
 */
export const FLIP_LEGACY_WALL_KINDS = ["back", "right", "front", "left", "other"] as const;
export type FlipLegacyWallKind = (typeof FLIP_LEGACY_WALL_KINDS)[number];

export const FLIP_WALL_KIND_LABELS: Record<FlipWallKind, string> = {
  back: "Back wall",
  right: "Right wall",
  front: "Front wall",
  left: "Left wall",
  island: "Island",
  peninsula: "Peninsula",
  other: "Other wall",
};

export const FLIP_DEFAULT_WALLS: ReadonlyArray<{ label: string; kind: FlipWallKind }> = [
  { label: "Wall 1", kind: "other" },
  { label: "Wall 2", kind: "other" },
  { label: "Wall 3", kind: "other" },
  { label: "Wall 4", kind: "other" },
];

export type FlipWallLike = { kind: FlipWallKind; label?: string | null };

export function isFlipWallKind(value: unknown): value is FlipWallKind {
  return typeof value === "string" && (FLIP_WALL_KINDS as readonly string[]).includes(value);
}

export function isFlipPerimeterWallKind(value: unknown): value is FlipPerimeterWallKind {
  return typeof value === "string" && (FLIP_PERIMETER_WALL_KINDS as readonly string[]).includes(value);
}

export function isFlipStandaloneWallKind(value: unknown): boolean {
  return value === "island";
}

function wallLabelText(label: string | null | undefined): string {
  return (label ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Resolve the explicit wall role. Legacy `right` / `other` rows whose label
 * contains "island" or "peninsula" map to those roles so older projects keep
 * working without rewriting stored ENUM values.
 */
export function resolveFlipWallKind(
  kind: string | null | undefined,
  label?: string | null,
): FlipWallKind {
  const token = typeof kind === "string" ? kind.trim().toLowerCase() : "";
  if (token === "island" || token === "peninsula") return token;
  const text = wallLabelText(label);
  const legacyKind = (FLIP_LEGACY_WALL_KINDS as readonly string[]).includes(token)
    ? (token as FlipLegacyWallKind)
    : "other";
  if ((legacyKind === "right" || legacyKind === "other") && text.includes("island")) {
    return "island";
  }
  if ((legacyKind === "right" || legacyKind === "other") && text.includes("peninsula")) {
    return "peninsula";
  }
  if (isFlipWallKind(token)) return token;
  return "other";
}

/**
 * Persist the explicit role. The live column is still the original ENUM, so
 * island and peninsula are stored as `other` until that column is widened.
 * Reads recover the role from the stored kind plus label.
 */
export function persistFlipWallKind(kind: FlipWallKind): FlipLegacyWallKind {
  if (kind === "island" || kind === "peninsula") return "other";
  return kind;
}

/** Keep a recoverable role word on the stored label while the DB ENUM stays legacy. */
export function persistFlipWallLabel(kind: FlipWallKind, label: string): string {
  const trimmed = label.replace(/\s+/g, " ").trim();
  if (kind === "island" && !trimmed.toLowerCase().includes("island")) {
    return trimmed ? `${trimmed} Island` : FLIP_WALL_KIND_LABELS.island;
  }
  if (kind === "peninsula" && !trimmed.toLowerCase().includes("peninsula")) {
    return trimmed ? `${trimmed} Peninsula` : FLIP_WALL_KIND_LABELS.peninsula;
  }
  return trimmed;
}

export function defaultFlipWallLabel(kind: FlipWallKind, fallbackIndex: number): string {
  if (kind === "other") return `Wall ${fallbackIndex}`;
  return FLIP_WALL_KIND_LABELS[kind];
}

export type FlipAccessDecision = {
  /** The feature screen itself is visible to this viewer. */
  canUseFeature: boolean;
  /** The reface path is visible to this viewer. */
  canUseReface: boolean;
  /** The feature is in Test mode for this viewer, so every screen gets TEST. */
  testLabel: boolean;
  /** Owner or an owner-added tester. */
  testAudience: boolean;
};

/**
 * Off is hidden from everyone, including the owner's customer-facing entry.
 * Test is visible only to the owner and owner-added testers by login. On is
 * visible to everyone. Reface cannot be live unless Flip My Kitchen is On.
 */
export function resolveFlipAccess(input: {
  featureState: FlipFeatureState;
  refaceState: FlipFeatureState;
  isOwner: boolean;
  isTester: boolean;
}): FlipAccessDecision {
  const testAudience = input.isOwner || input.isTester;
  const canUseFeature =
    input.featureState === "on" ||
    (input.featureState === "test" && testAudience);
  const refaceLive = input.featureState === "on" && input.refaceState === "on";
  const refaceTest =
    input.featureState !== "off" &&
    input.refaceState === "test" &&
    testAudience;
  return {
    canUseFeature,
    canUseReface: canUseFeature && (refaceLive || refaceTest),
    testLabel: canUseFeature && input.featureState === "test",
    testAudience,
  };
}

/**
 * Reface may never be stronger than Flip My Kitchen. Turning the feature Off
 * turns Reface Off; putting the feature into Test clamps a live Reface path to
 * Test so it cannot stay live behind a private feature.
 */
export function clampFlipRefaceForFeature(
  nextFeature: FlipFeatureState,
  currentReface: FlipFeatureState,
): FlipFeatureState {
  if (nextFeature === "off") return "off";
  if (nextFeature === "test" && currentReface === "on") return "test";
  return currentReface;
}

/**
 * A rectangle needs two distinct measurements. The back wall supplies width;
 * the left wall (or right, if left is absent) supplies depth. The Phase 2
 * detector replaces this provisional outline with the measured wall shape.
 */
export function flipRoomDimensionWalls<T extends FlipWallLike>(
  walls: readonly T[],
): { widthWall: T | null; depthWall: T | null } {
  const resolved = walls.map((wall) => ({
    wall,
    kind: resolveFlipWallKind(wall.kind, wall.label),
  }));
  const widthWall =
    resolved.find((entry) => entry.kind === "back")?.wall ??
    resolved.find((entry) => isFlipPerimeterWallKind(entry.kind))?.wall ??
    walls[0] ??
    null;
  const depthWall =
    resolved.find((entry) => entry.kind === "left" && entry.wall !== widthWall)?.wall ??
    resolved.find((entry) => entry.kind === "right" && entry.wall !== widthWall)?.wall ??
    resolved.find(
      (entry) =>
        entry.wall !== widthWall &&
        entry.kind !== "island" &&
        entry.kind !== "peninsula",
    )?.wall ??
    resolved.find((entry) => entry.wall !== widthWall)?.wall ??
    null;
  return { widthWall, depthWall };
}

/**
 * Room size for the designer. Facing walls are often different lengths, so each
 * side uses the longer one; otherwise cabinets on the longer wall do not fit.
 * Neutral walls fill back, right, front, left in order, so 1 faces 3 and 2 faces 4.
 */
export function flipDesignerRoomSize(
  walls: readonly (FlipWallLike & { lengthIn: number | null })[],
): { width: number | null; depth: number | null } {
  const { widthWall, depthWall } = flipRoomDimensionWalls(walls);
  const kinds = walls.map((wall) => resolveFlipWallKind(wall.kind, wall.label));
  const usable = (length: number | null | undefined): length is number =>
    length != null && Number.isFinite(length) && length > 0;
  const longest = (base: number | null | undefined, sides: readonly string[], offset: number): number | null => {
    const neutral = kinds.every((kind) => kind === "other");
    const lengths = walls
      .filter((_, index) => (neutral ? index < 4 && index % 2 === offset : sides.includes(kinds[index]!)))
      .map((wall) => wall.lengthIn)
      .concat(base ?? null)
      .filter(usable);
    return lengths.length > 0 ? Math.max(...lengths) : null;
  };
  return {
    width: longest(widthWall?.lengthIn, ["back", "front"], 0),
    depth: longest(depthWall?.lengthIn, ["left", "right"], 1),
  };
}

/** Fallback room width or depth when only one photographed wall has a length. */
export const FLIP_DEFAULT_ROOM_DIMENSION_IN = 120;

export type FlipDesignerReadyWall = FlipWallLike & {
  id: number;
  lengthIn: number | null;
  photoCount: number;
};

export type FlipDesignerRoomResolution<T extends FlipDesignerReadyWall> =
  | {
      ok: true;
      photographedWalls: T[];
      readyWalls: T[];
      widthWall: T | null;
      depthWall: T | null;
      width: number;
      depth: number;
    }
  | {
      ok: false;
      message: string;
    };

function positiveLengthIn(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Designer readiness uses photographed walls only. Empty walls without photos
 * stay on the project and are skipped. Tape confirmation is optional once a
 * photographed wall has a positive length from tape or a photo estimate.
 */
export function resolveFlipDesignerRoom<T extends FlipDesignerReadyWall>(
  walls: readonly T[],
): FlipDesignerRoomResolution<T> {
  const photographedWalls = walls.filter((wall) => wall.photoCount > 0);
  if (photographedWalls.length === 0) {
    return {
      ok: false,
      message: "Add a photo for at least one wall before opening the designer.",
    };
  }
  const readyWalls = photographedWalls.filter((wall) => positiveLengthIn(wall.lengthIn) != null);
  if (readyWalls.length === 0) {
    return {
      ok: false,
      message: "Detect a photographed wall, or enter a wall length, before opening the designer.",
    };
  }
  const { widthWall, depthWall } = flipRoomDimensionWalls(readyWalls);
  const size = flipDesignerRoomSize(readyWalls);
  const width = size.width ?? FLIP_DEFAULT_ROOM_DIMENSION_IN;
  const depth = size.depth ?? FLIP_DEFAULT_ROOM_DIMENSION_IN;
  return {
    ok: true,
    photographedWalls,
    readyWalls,
    widthWall,
    depthWall,
    width,
    depth,
  };
}

const UNICODE_FRACTIONS: Record<string, string> = {
  "¼": " 1/4",
  "½": " 1/2",
  "¾": " 3/4",
  "⅛": " 1/8",
  "⅜": " 3/8",
  "⅝": " 5/8",
  "⅞": " 7/8",
};

function parseSimpleInches(raw: string): number | null {
  const value = raw
    .trim()
    .toLowerCase()
    .replace(/[”"]/g, "")
    .replace(/\s+/g, " ");
  if (!value) return null;
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);

  const mixed = value.match(/^(\d+)(?:[-\s]+)(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const denominator = Number(mixed[3]);
    if (!Number.isInteger(denominator) || denominator <= 0) return null;
    return Number(mixed[1]) + Number(mixed[2]) / denominator;
  }

  const fraction = value.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction) {
    const denominator = Number(fraction[2]);
    if (!Number.isInteger(denominator) || denominator <= 0) return null;
    return Number(fraction[1]) / denominator;
  }

  return null;
}

/**
 * Accepts whole inches, decimals, fractions and mixed numbers the way a
 * customer writes them: "70", "70.25", "70 1/4", "70-1/4", "70¼", and feet
 * with inches such as "5' 10 1/2".
 */
export function parseInchInput(raw: string): number | null {
  let value = raw.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/[¼½¾⅛⅜⅝⅞]/g, (fraction) => UNICODE_FRACTIONS[fraction] ?? fraction);
  value = value.replace(/[”"]/g, "");

  const feet = value.match(/^(\d+(?:\.\d+)?)\s*'\s*(.*)$/);
  if (feet) {
    const feetValue = Number(feet[1]);
    const rest = feet[2].trim();
    if (!Number.isFinite(feetValue)) return null;
    if (!rest) return feetValue * 12;
    const inches = parseSimpleInches(rest);
    return inches == null ? null : feetValue * 12 + inches;
  }

  return parseSimpleInches(value);
}

/** Display inches as a practical mixed number rounded to the nearest 1/8. */
export function formatInches(value: number): string {
  if (!Number.isFinite(value)) return "";
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  let whole = Math.floor(absolute + 1e-9);
  let eighths = Math.round((absolute - whole) * 8);
  if (eighths === 8) {
    whole += 1;
    eighths = 0;
  }
  if (eighths === 0) return `${sign}${whole}`;
  const divisor = eighths % 4 === 0 ? 4 : eighths % 2 === 0 ? 2 : 1;
  const numerator = eighths / divisor;
  const denominator = 8 / divisor;
  return `${sign}${whole > 0 ? `${whole} ` : ""}${numerator}/${denominator}`;
}
