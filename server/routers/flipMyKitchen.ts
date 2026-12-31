/**
 * Flip My Kitchen — Phase 3 API.
 *
 * Phase 1 is the private-test foundation and the photo/check-screen flow:
 *  - two owner-controlled Off/Test/On switches;
 *  - owner-added testers, checked by login;
 *  - private wall photos with EXIF stripped and a signed-URL read path;
 *  - per-wall tape measurements and confirmations;
 *  - opening a confirmed rectangle in the existing Designer.
 *
 * Phase 2 adds private AI wall detection with perspective correction and item
 * confidence, needs-input review, front-level confidence, gap checks, customer
 * edits, and detected windows/door openings in the existing room format.
 *
 * Phase 3 adds ADA / intake preferences, a side-by-side Reface vs New Kitchen
 * estimate, and a deterministic 3D Designer handoff. Preferences stay in
 * existing JSON metadata so this phase needs no schema migration.
 */
import type { FlipKitchenShape } from "../../shared/flipWallGraph";
import { flipReturnWallsForShape, flipWallsBeyondShape, toFlipKitchenShape } from "../../shared/flipShapeWalls";
import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import {
  flipDetectedItems,
  flipFeatureSettings,
  flipPhotos,
  flipProjects,
  flipTesters,
  flipWallDetections,
  flipWalls,
  kitchenDesigns,
  users,
} from "../../drizzle/schema";
import {
  FLIP_DEFAULT_WALLS,
  FLIP_FEATURE_STATES,
  FLIP_WALL_KINDS,
  clampFlipRefaceForFeature,
  defaultFlipWallLabel,
  persistFlipWallKind,
  persistFlipWallLabel,
  resolveFlipAccess,
  resolveFlipDesignerRoom,
  resolveFlipWallKind,
  type FlipFeatureState,
  type FlipWallKind,
} from "@shared/flipMyKitchen";
import {
  pickFlipReturnWallSlot,
  FLIP_KITCHEN_SHAPES,
  FLIP_WALL_ENDS,
  resolveFlipWallGraph,
} from "@shared/flipWallGraph";
import {
  FLIP_CABINET_KINDS,
  FLIP_FRONT_KINDS,
  FLIP_ITEM_KINDS,
  type FlipBoundingBox,
  type FlipCameraAngle,
  type FlipCeilingSource,
  type FlipDesignSuggestion,
  type FlipDetectedItem,
  type FlipDetectionSummary,
  type FlipFront,
  type FlipFrontKind,
  type FlipItemKind,
  type FlipWallDetection,
} from "@shared/flipLayout";
import {
  FLIP_DEFAULT_INTAKE,
  FLIP_DESIGNER_MODES,
  FLIP_GOALS,
  FLIP_ROOM_TYPES,
  flipIntakeView,
  stripFlipIntakeNotes,
  withFlipIntakeNote,
  type FlipIntakePreferences,
} from "@shared/flipIntake";
import {
  buildFlipDesignerHandoff,
  buildFlipSideBySideQuote,
  type FlipQuoteWall,
} from "@shared/flipQuote";
import type { TierMarkupBps } from "@shared/margins";
import {
  normalizeTier,
  resolveStorefrontTier,
  type PricingTier,
} from "@shared/pricingTier";
import { loadFlipBlindPictures, runFlipBlindPicture } from "../lib/flipBlindTest";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { getDb, getPricingSettings, isOwnerIdentity } from "../db";
import { processFlipPhotoBuffer } from "../lib/flipPhoto";
import {
  buildFlipWallDetection,
  defaultFlipAngleShotFields,
  detectFlipWallWithAi,
  FLIP_WALL_DETECTION_MODEL,
  FLIP_WALL_DETECTION_PROMPT_VERSION,
  MAX_FLIP_FRONTS_PER_CABINET,
  MAX_FLIP_ITEMS_PER_WALL,
  isFlipDetectionTimeoutError,
  readFlipAngleFromNotes,
  readFlipCornersFromNotes,
  stripFlipAngleNotes,
  stripFlipCornerNotes,
  withFlipAngleDetectionNotes,
  withFlipCornerDetectionNotes,
  type FlipAngleShotFields,
  type FlipPreparedAdjacentWall,
  type FlipPreparedDetection,
} from "../lib/flipWallDetection";
import {
  getFlipBenchmarkSummary,
  runFlipBenchmark,
  summarizeFlipProjectPriceCompare,
  type FlipBenchmarkMode,
} from "../lib/flipBenchmarkHarness";
import {
  loadStoredFlipIntake,
  resolveFlipIntake,
  saveStoredFlipIntake,
} from "../lib/flipIntakeStore";
import { buildFlipDesignSuggestions } from "../lib/flipDesignSuggestions";
import {
  loadFlipPricingConfig,
  saveFlipPricingConfig,
} from "../lib/flipPricingConfigStore";
import type { FlipPricingConfig } from "@shared/flipPricingConfig";
import {
  loadStoredFlipLayout,
  resolveFlipStoredLayout,
  saveStoredFlipLayout,
} from "../lib/flipLayoutStore";
import {
  buildFlipDesignerLayout,
  flipDesignerLayoutNeedsRefresh,
  type FlipDesignerSourceWall,
} from "../flip/designerLayout";
import {
  PRIVATE_BUCKET,
  storageDeleteFromBucket,
  storageFetchObject,
  storageGetSignedUrl,
  storagePut,
} from "../storage";

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type FlipSettings = Pick<
  typeof flipFeatureSettings.$inferSelect,
  "id" | "featureState" | "refaceState" | "updatedByUserId" | "updatedAt"
>;
type FlipPhotoView = Pick<
  typeof flipPhotos.$inferSelect,
  "id" | "projectId" | "wallId" | "kind" | "mimeType" | "sizeBytes" | "width" | "height" | "createdAt"
>;
type FlipWallDetectionRow = typeof flipWallDetections.$inferSelect;
type FlipDetectedItemRow = typeof flipDetectedItems.$inferSelect;

const featureStateInput = z.enum(FLIP_FEATURE_STATES);
const wallKindInput = z.enum(FLIP_WALL_KINDS);
const flipGoalInput = z.enum(FLIP_GOALS);
const flipRoomTypeInput = z.enum(FLIP_ROOM_TYPES);
const flipDesignerModeInput = z.enum(FLIP_DESIGNER_MODES);
const flipKitchenShapeInput = z.preprocess((value) => toFlipKitchenShape(value) ?? value, z.enum(FLIP_KITCHEN_SHAPES));
const flipWallEndInput = z.enum(FLIP_WALL_ENDS);
const flipWallConnectionInput = z.object({
  fromWallId: z.number().int().positive(),
  fromEnd: flipWallEndInput,
  toWallId: z.number().int().positive(),
  toEnd: flipWallEndInput,
  angleDeg: z.number().positive().lt(360),
});
const flipIntakeFields = {
  isAda: z.boolean().optional(),
  goal: flipGoalInput.optional(),
  roomType: flipRoomTypeInput.optional(),
  refaceMaterialId: z.string().trim().min(1).max(80).nullable().optional(),
};
const flipRefaceMaterialInput = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  grade: z.enum(["paint", "stain"]),
  doorPerSqFtUsd: z.number().min(0).max(500),
  drawerFrontPerSqFtUsd: z.number().min(0).max(500),
  endPanelPerSqFtUsd: z.number().min(0).max(500),
  minPieceSqFt: z.number().min(0).max(20),
  notes: z.string().trim().max(500).optional(),
});
const flipPricingTierInput = z.enum(["homeowner", "contractor", "wholesale"]);
const flipLayoutFields = {
  kitchenShape: flipKitchenShapeInput.optional(),
  wallConnections: z.array(flipWallConnectionInput).max(24).optional(),
};
const MAX_WALLS = 12;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

const OFF_SETTINGS: FlipSettings = {
  id: 0,
  featureState: "off",
  refaceState: "off",
  updatedByUserId: null,
  updatedAt: new Date(0),
};

function numeric(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Only a tape-confirmed wall length may be sent into vision detection or
 * plane calibration. A previously saved photo estimate must not be echoed
 * back to Gemini or used to lock the homography on a re-run.
 */
export function tapeConfirmedFlipDetectionLengthIn(wall: {
  lengthIn: unknown;
  tapeConfirmed?: boolean | null;
}): number | null {
  if (wall.tapeConfirmed !== true) return null;
  const wallLength = numeric(wall.lengthIn);
  return wallLength != null && wallLength > 0 ? wallLength : null;
}

function projectView(
  row: typeof flipProjects.$inferSelect,
  intake?: FlipIntakePreferences,
) {
  return {
    id: row.id,
    userId: row.userId,
    affiliateId: row.affiliateId,
    name: row.name,
    status: row.status,
    isTest: row.isTest,
    designId: row.designId,
    ceilingHeightIn: numeric(row.ceilingHeightIn),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...flipIntakeView(intake ?? FLIP_DEFAULT_INTAKE),
  };
}

function wallView(row: typeof flipWalls.$inferSelect) {
  return {
    id: row.id,
    projectId: row.projectId,
    sortOrder: row.sortOrder,
    label: row.label,
    kind: resolveFlipWallKind(row.kind, row.label),
    lengthIn: numeric(row.lengthIn),
    tapeConfirmed: row.tapeConfirmed,
    tapeConfirmedByUserId: row.tapeConfirmedByUserId,
    tapeConfirmedAt: row.tapeConfirmedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function photoView(row: FlipPhotoView) {
  return {
    id: row.id,
    projectId: row.projectId,
    wallId: row.wallId,
    kind: row.kind,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    width: row.width,
    height: row.height,
    createdAt: row.createdAt,
  };
}

async function loadFlipSettings(db: Database): Promise<FlipSettings> {
  const [row] = await db
    .select()
    .from(flipFeatureSettings)
    .orderBy(asc(flipFeatureSettings.id))
    .limit(1);
  return row ?? OFF_SETTINGS;
}

async function ensureFlipSettingsRow(db: Database): Promise<void> {
  const current = await loadFlipSettings(db);
  if (current.id > 0) return;
  await db.insert(flipFeatureSettings).values({
    id: 1,
    featureState: "off",
    refaceState: "off",
  });
}

async function isTester(db: Database, userId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: flipTesters.id })
    .from(flipTesters)
    .where(eq(flipTesters.userId, userId))
    .limit(1);
  return Boolean(row);
}

async function accessFor(db: Database, user: { id: number; openId?: string | null; email?: string | null } | null) {
  const settings = await loadFlipSettings(db);
  const owner = Boolean(user && isOwnerIdentity({ openId: user.openId ?? "", email: user.email ?? null }));
  const tester = user ? await isTester(db, user.id) : false;
  const access = resolveFlipAccess({
    featureState: settings.featureState,
    refaceState: settings.refaceState,
    isOwner: owner,
    isTester: tester,
  });
  return { settings, owner, tester, access };
}

async function assertCanUseFeature(db: Database, user: { id: number; openId?: string | null; email?: string | null }) {
  const result = await accessFor(db, user);
  if (!result.access.canUseFeature) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Flip My Kitchen is not available.",
    });
  }
  return result;
}

function requireOwner(user: { openId?: string | null; email?: string | null }): void {
  if (!isOwnerIdentity({ openId: user.openId ?? "", email: user.email ?? null })) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the owner can change Flip My Kitchen switches.",
    });
  }
}

async function ownedProject(db: Database, userId: number, projectId: number) {
  const [project] = await db
    .select()
    .from(flipProjects)
    .where(and(eq(flipProjects.id, projectId), eq(flipProjects.userId, userId)))
    .limit(1);
  if (!project) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Flip My Kitchen project not found." });
  }
  return project;
}

async function ownedWall(db: Database, projectId: number, wallId: number) {
  const [wall] = await db
    .select()
    .from(flipWalls)
    .where(and(eq(flipWalls.id, wallId), eq(flipWalls.projectId, projectId)))
    .limit(1);
  if (!wall) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Wall not found in this project." });
  }
  return wall;
}

function flipItemView(row: FlipDetectedItemRow): FlipDetectedItem {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    leftIn: numeric(row.leftIn),
    widthIn: numeric(row.widthIn),
    heightIn: numeric(row.heightIn),
    bottomIn: numeric(row.bottomIn),
    aiLeftIn: numeric(row.aiLeftIn),
    aiWidthIn: numeric(row.aiWidthIn),
    aiHeightIn: numeric(row.aiHeightIn),
    aiBottomIn: numeric(row.aiBottomIn),
    confidence: numeric(row.confidence) ?? 0,
    needsInput: row.needsInput,
    needsInputReason: row.needsInputReason,
    tapeConfirmed: row.tapeConfirmed,
    source: row.source,
    fronts: Array.isArray(row.fronts) ? (row.fronts as FlipFront[]) : [],
    notes: row.notes,
    bbox: row.bbox,
  };
}

export function detectionStaleReasons(
  row: Pick<FlipWallDetectionRow, "status" | "tapeLengthIn" | "photoId" | "ceilingHeightIn">,
  wall: { lengthIn: unknown; tapeConfirmed: boolean },
  project: Pick<typeof flipProjects.$inferSelect, "ceilingHeightIn">,
  currentPhotoId: number | null,
): string[] {
  if (row.status !== "complete") return [];
  const reasons: string[] = [];
  const wallLength = numeric(wall.lengthIn);
  const detectedLength = numeric(row.tapeLengthIn);
  if (
    wallLength == null ||
    detectedLength == null ||
    Math.abs(wallLength - detectedLength) > 0.5
  ) {
    reasons.push("The wall length changed since detection.");
  }
  if (row.photoId != null && currentPhotoId !== row.photoId) {
    reasons.push("The wall photo changed since detection.");
  }
  const currentCeiling = numeric(project.ceilingHeightIn);
  const detectedCeiling = numeric(row.ceilingHeightIn);
  if (
    currentCeiling != null &&
    detectedCeiling != null &&
    Math.abs(currentCeiling - detectedCeiling) > 0.01
  ) {
    reasons.push("The ceiling height changed since detection.");
  }
  return reasons;
}

function flipAngleFieldsFromNotes(notes: readonly string[] | null | undefined): FlipAngleShotFields {
  return readFlipAngleFromNotes(notes) ?? defaultFlipAngleShotFields();
}

function flipDetectionSummary(
  fields: FlipAngleShotFields,
  designSuggestions: FlipDesignSuggestion[] = [],
): FlipDetectionSummary {
  return {
    cameraAngle: fields.cameraAngle as FlipCameraAngle,
    isAngleShot: fields.isAngleShot,
    angleShotReason: fields.angleShotReason,
    angleWarning: fields.angleWarning,
    warnings: fields.warnings,
    designSuggestions,
  };
}

function visibleDetectionNotes(notes: readonly string[] | null | undefined): string[] {
  return stripFlipCornerNotes(stripFlipAngleNotes(stripFlipIntakeNotes(Array.isArray(notes) ? notes : [])));
}

function flipDetectionView(
  row: FlipWallDetectionRow,
  itemRows: FlipDetectedItemRow[],
  wall: typeof flipWalls.$inferSelect,
  project: typeof flipProjects.$inferSelect,
  currentPhotoId: number | null,
): FlipWallDetection {
  const staleReasons = detectionStaleReasons(row, wall, project, currentPhotoId);
  const storedNotes = Array.isArray(row.notes) ? row.notes : [];
  const angle = flipAngleFieldsFromNotes(storedNotes);
  const items = itemRows.map(flipItemView);
  const designSuggestions =
    row.status === "complete" ? buildFlipDesignSuggestions(items) : [];
  const summary = flipDetectionSummary(angle, designSuggestions);
  const adjacentWalls = readFlipCornersFromNotes(storedNotes);
  return {
    id: row.id,
    status: row.status,
    photoId: row.photoId,
    wallQuad: row.wallQuad,
    tapeLengthIn: numeric(row.tapeLengthIn),
    ceilingHeightIn: numeric(row.ceilingHeightIn),
    ceilingConfidence: numeric(row.ceilingConfidence),
    ceilingSource: row.ceilingSource as FlipCeilingSource,
    wallConfidence: numeric(row.wallConfidence),
    notes: visibleDetectionNotes(storedNotes),
    warnings: summary.warnings,
    cameraAngle: summary.cameraAngle,
    isAngleShot: summary.isAngleShot,
    angleShotReason: summary.angleShotReason,
    angleWarning: summary.angleWarning,
    detectionSummary: summary,
    designSuggestions,
    adjacentWalls,
    cornerAngles: adjacentWalls.map((corner) => corner.cornerAngleDeg),
    error: row.error,
    stale: staleReasons.length > 0,
    staleReasons,
    items,
  };
}

async function deleteWallDetection(db: Database, wallId: number): Promise<void> {
  await db.delete(flipDetectedItems).where(eq(flipDetectedItems.wallId, wallId));
  await db.delete(flipWallDetections).where(eq(flipWallDetections.wallId, wallId));
}

function decimalOrNull(value: number | null): string | null {
  return value == null ? null : value.toFixed(3);
}

function sanitizeReason(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed.slice(0, 500) : null;
}

function confidenceString(value: number): string {
  return Math.max(0, Math.min(1, value)).toFixed(4);
}

async function replaceWallDetection(
  db: Database,
  input: {
    projectId: number;
    wallId: number;
    photoId: number;
    prepared: FlipPreparedDetection;
  },
): Promise<void> {
  const now = new Date();
  const { prepared } = input;
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: flipWallDetections.id })
      .from(flipWallDetections)
      .where(eq(flipWallDetections.wallId, input.wallId))
      .limit(1);
    let detectionId: number;
    if (existing) {
      detectionId = existing.id;
      await tx
        .update(flipWallDetections)
        .set({
          projectId: input.projectId,
          photoId: input.photoId,
          status: "complete",
          tapeLengthIn: decimalOrNull(prepared.tapeLengthIn),
          ceilingHeightIn: decimalOrNull(prepared.ceilingHeightIn),
          ceilingConfidence: confidenceString(prepared.ceilingConfidence),
          ceilingSource: prepared.ceilingSource,
          wallConfidence: confidenceString(prepared.wallConfidence),
          wallQuad: prepared.wallQuad,
          notes: withFlipCornerDetectionNotes(
            withFlipAngleDetectionNotes(prepared.notes, prepared),
            prepared.adjacentWalls,
          ),
          model: FLIP_WALL_DETECTION_MODEL,
          promptVersion: FLIP_WALL_DETECTION_PROMPT_VERSION,
          error: null,
          lastAttemptAt: now,
          updatedAt: now,
        })
        .where(eq(flipWallDetections.id, detectionId));
      await tx.delete(flipDetectedItems).where(eq(flipDetectedItems.wallId, input.wallId));
    } else {
      const result = await tx.insert(flipWallDetections).values({
        projectId: input.projectId,
        wallId: input.wallId,
        photoId: input.photoId,
        status: "complete",
        tapeLengthIn: decimalOrNull(prepared.tapeLengthIn),
        ceilingHeightIn: decimalOrNull(prepared.ceilingHeightIn),
        ceilingConfidence: confidenceString(prepared.ceilingConfidence),
        ceilingSource: prepared.ceilingSource,
        wallConfidence: confidenceString(prepared.wallConfidence),
        wallQuad: prepared.wallQuad,
        notes: withFlipCornerDetectionNotes(
          withFlipAngleDetectionNotes(prepared.notes, prepared),
          prepared.adjacentWalls,
        ),
        model: FLIP_WALL_DETECTION_MODEL,
        promptVersion: FLIP_WALL_DETECTION_PROMPT_VERSION,
        error: null,
        lastAttemptAt: now,
      });
      detectionId = Number((result as unknown as [{ insertId: number }])[0].insertId);
    }
    if (prepared.items.length > 0) {
      await tx.insert(flipDetectedItems).values(
        prepared.items.map((item, index) => ({
          projectId: input.projectId,
          wallId: input.wallId,
          detectionId,
          sortOrder: index,
          kind: item.kind,
          label: item.label,
          leftIn: decimalOrNull(item.leftIn),
          widthIn: decimalOrNull(item.widthIn),
          heightIn: decimalOrNull(item.heightIn),
          bottomIn: decimalOrNull(item.bottomIn),
          aiLeftIn: decimalOrNull(item.aiLeftIn),
          aiWidthIn: decimalOrNull(item.aiWidthIn),
          aiHeightIn: decimalOrNull(item.aiHeightIn),
          aiBottomIn: decimalOrNull(item.aiBottomIn),
          confidence: confidenceString(item.confidence),
          source: item.source,
          needsInput: item.needsInput,
          needsInputReason: item.needsInputReason,
          tapeConfirmed: item.tapeConfirmed,
          fronts: item.fronts,
          notes: item.notes,
          bbox: item.bbox,
        })),
      );
    }
    await tx
      .update(flipProjects)
      .set({ updatedAt: now })
      .where(eq(flipProjects.id, input.projectId));
  });
}

function adjacentPreparedAsDetection(adjacent: FlipPreparedAdjacentWall): FlipPreparedDetection {
  return {
    tapeLengthIn: adjacent.tapeLengthIn,
    estimatedWallLengthIn: adjacent.estimatedWallLengthIn,
    ceilingHeightIn: adjacent.ceilingHeightIn,
    ceilingConfidence: adjacent.ceilingConfidence,
    ceilingSource: adjacent.ceilingSource,
    wallConfidence: adjacent.wallConfidence,
    wallQuad: adjacent.wallQuad,
    notes: adjacent.notes,
    items: adjacent.items,
    adjacentWalls: [],
    designSuggestions: adjacent.designSuggestions ?? buildFlipDesignSuggestions(adjacent.items),
    cameraAngle: adjacent.cameraAngle,
    isAngleShot: adjacent.isAngleShot,
    angleShotReason: adjacent.angleShotReason,
    angleWarning: adjacent.angleWarning,
    warnings: adjacent.warnings,
  };
}

async function populateAdjacentFlipWallsFromWidePhoto(
  db: Database,
  input: {
    projectId: number;
    primaryWallId: number;
    photoId: number;
    adjacentWalls: readonly FlipPreparedAdjacentWall[];
    kitchenShape: FlipKitchenShape | null;
  },
): Promise<void> {
  if (input.adjacentWalls.length === 0) return;
  const [walls, photos] = await Promise.all([
    db
      .select()
      .from(flipWalls)
      .where(eq(flipWalls.projectId, input.projectId))
      .orderBy(asc(flipWalls.sortOrder), asc(flipWalls.id)),
    db
      .select({ wallId: flipPhotos.wallId, kind: flipPhotos.kind })
      .from(flipPhotos)
      .where(eq(flipPhotos.projectId, input.projectId)),
  ]);
  const occupiedWallIds = new Set<number>(
    photos
      .filter((photo) => photo.kind === "wall" && photo.wallId != null)
      .map((photo) => photo.wallId as number),
  );
  const otherWallsWithPhotos = Array.from(occupiedWallIds).filter((id) => id !== input.primaryWallId).length;
  occupiedWallIds.add(input.primaryWallId);
  // Two photos of an L each show both walls; the second photo must not add a third.
  for (const adjacent of flipReturnWallsForShape(input.adjacentWalls, input.kitchenShape, otherWallsWithPhotos)) {
    const picked = pickFlipReturnWallSlot({
      walls,
      occupiedWallIds,
      primaryWallId: input.primaryWallId,
      side: adjacent.side,
      label: adjacent.label,
      kitchenShape: input.kitchenShape,
    });
    // Keep the detected corner even when the matching slot already has its own photo.
    if (!picked) continue;
    const slot = picked.wall;
    for (const [wallId, kind] of [[slot.id, picked.kind], [input.primaryWallId, picked.primaryKind]] as const) {
      if (!kind) continue;
      const row = walls.find((entry) => entry.id === wallId);
      // "Right Wall" cannot stay the name of a wall that turned out to be on the left.
      const label = row && /^(?:left|right) wall$/i.test(row.label.trim()) && kind !== "back" ? `${kind === "left" ? "Left" : "Right"} Wall` : row?.label;
      await db
        .update(flipWalls)
        .set({ kind, ...(label ? { label } : {}), updatedAt: new Date() })
        .where(and(eq(flipWalls.id, wallId), eq(flipWalls.projectId, input.projectId)));
      if (row) {
        row.kind = kind;
        if (label) row.label = label;
      }
    }
    await replaceWallDetection(db, {
      projectId: input.projectId,
      wallId: slot.id,
      photoId: input.photoId,
      prepared: adjacentPreparedAsDetection(adjacent),
    });
    const estimatedLength =
      adjacent.estimatedWallLengthIn != null && adjacent.estimatedWallLengthIn > 0
        ? adjacent.estimatedWallLengthIn
        : adjacent.tapeLengthIn;
    if (!slot.tapeConfirmed && estimatedLength != null && estimatedLength > 0) {
      await db
        .update(flipWalls)
        .set({
          lengthIn: estimatedLength.toFixed(3),
          tapeConfirmed: false,
          tapeConfirmedByUserId: null,
          tapeConfirmedAt: null,
          updatedAt: new Date(),
        })
        .where(and(eq(flipWalls.id, slot.id), eq(flipWalls.projectId, input.projectId)));
    }
    occupiedWallIds.add(slot.id);
  }
}

async function recordDetectionFailure(
  db: Database,
  input: {
    projectId: number;
    wallId: number;
    photoId: number;
    tapeLengthIn: number | null;
    ceilingHeightIn: number | null;
    message: string;
  },
): Promise<void> {
  const now = new Date();
  const [existing] = await db
    .select({ id: flipWallDetections.id, status: flipWallDetections.status })
    .from(flipWallDetections)
    .where(eq(flipWallDetections.wallId, input.wallId))
    .limit(1);
  const ceilingSource: FlipCeilingSource = input.ceilingHeightIn != null ? "customer" : "default";
  if (existing) {
    await db
      .update(flipWallDetections)
      .set({
        error: input.message,
        lastAttemptAt: now,
        model: FLIP_WALL_DETECTION_MODEL,
        promptVersion: FLIP_WALL_DETECTION_PROMPT_VERSION,
        updatedAt: now,
        ...(existing.status === "failed"
          ? {
              projectId: input.projectId,
              photoId: input.photoId,
              tapeLengthIn: decimalOrNull(input.tapeLengthIn),
              ceilingHeightIn: decimalOrNull(input.ceilingHeightIn),
              ceilingSource,
            }
          : {}),
      })
      .where(eq(flipWallDetections.id, existing.id));
  } else {
    await db.insert(flipWallDetections).values({
      projectId: input.projectId,
      wallId: input.wallId,
      photoId: input.photoId,
      status: "failed",
      tapeLengthIn: decimalOrNull(input.tapeLengthIn),
      ceilingHeightIn: decimalOrNull(input.ceilingHeightIn),
      ceilingSource,
      error: input.message,
      lastAttemptAt: now,
      model: FLIP_WALL_DETECTION_MODEL,
      promptVersion: FLIP_WALL_DETECTION_PROMPT_VERSION,
    });
  }
}

export function userFacingDetectionError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/GEMINI_API_KEY|not configured/i.test(raw)) {
    return "AI layout detection is not configured yet. Ask the owner to add the AI key.";
  }
  if (isFlipDetectionTimeoutError(error) || /timed out|timeout/i.test(raw)) {
    return "Wall detection timed out before the AI finished reading this photo. Try again.";
  }
  if (/invalid layout|incomplete layout|empty layout/i.test(raw)) {
    return "The AI returned an unreadable layout. Try a clearer, straight-on photo.";
  }
  if (/flip-storage/i.test(raw)) {
    return "The wall photo could not be read for detection. Try again.";
  }
  if (/could not estimate this wall's length/i.test(raw)) {
    return "The AI could not estimate this wall's length from the photo. Try a clearer, straight-on photo.";
  }
  return "The AI could not read this wall. Try a clearer, straight-on photo.";
}

async function loadProjectView(db: Database, project: typeof flipProjects.$inferSelect) {
  const [walls, photos, detections, detectedItems] = await Promise.all([
    db
      .select()
      .from(flipWalls)
      .where(eq(flipWalls.projectId, project.id))
      .orderBy(asc(flipWalls.sortOrder), asc(flipWalls.id)),
    db
      .select()
      .from(flipPhotos)
      .where(eq(flipPhotos.projectId, project.id))
      .orderBy(asc(flipPhotos.createdAt), asc(flipPhotos.id)),
    db
      .select()
      .from(flipWallDetections)
      .where(eq(flipWallDetections.projectId, project.id)),
    db
      .select()
      .from(flipDetectedItems)
      .where(eq(flipDetectedItems.projectId, project.id))
      .orderBy(asc(flipDetectedItems.wallId), asc(flipDetectedItems.sortOrder), asc(flipDetectedItems.id)),
  ]);
  const views = photos.map(photoView);
  const wallPhotos = new Map<number, FlipPhotoView>();
  for (const view of views) {
    if (view.kind === "wall" && view.wallId != null && !wallPhotos.has(view.wallId)) {
      wallPhotos.set(view.wallId, view);
    }
  }
  const detectionByWall = new Map(detections.map((detection) => [detection.wallId, detection]));
  const itemsByWall = new Map<number, FlipDetectedItemRow[]>();
  for (const item of detectedItems) {
    const list = itemsByWall.get(item.wallId) ?? [];
    list.push(item);
    itemsByWall.set(item.wallId, list);
  }
  let roomData: unknown;
  if (project.designId != null) {
    const [design] = await db
      .select({ roomData: kitchenDesigns.roomData })
      .from(kitchenDesigns)
      .where(eq(kitchenDesigns.id, project.designId))
      .limit(1);
    roomData = design?.roomData;
  }
  const intake = await loadStoredFlipIntake({
    userId: project.userId,
    projectId: project.id,
    detectionNotes: detections.map((detection) => detection.notes),
    roomData,
  });
  const storedLayout = await loadStoredFlipLayout({
    userId: project.userId,
    projectId: project.id,
    detectionNotes: detections.map((detection) => detection.notes),
    roomData,
  });
  const graph = resolveFlipWallGraph({
    kitchenShape: storedLayout.kitchenShape,
    wallConnections: storedLayout.wallConnections,
    walls,
  });
  // Last guard: whatever was read or saved before, an L never shows, prices or designs a third wall.
  const beyondShape = flipWallsBeyondShape(
    walls.map((wall) => ({ id: wall.id, kind: wall.kind, label: wall.label, hasPhoto: wallPhotos.has(wall.id), items: itemsByWall.get(wall.id) ?? [] })),
    storedLayout.kitchenShape,
  );
  return {
    project: { ...projectView(project, intake), ...graph },
    walls: walls.map((wall) => {
      const detection = detectionByWall.has(wall.id) && !beyondShape.has(wall.id)
        ? flipDetectionView(
            detectionByWall.get(wall.id)!,
            itemsByWall.get(wall.id) ?? [],
            wall,
            project,
            wallPhotos.get(wall.id)?.id ?? null,
          )
        : null;
      return {
        ...wallView(wall),
        photos: views.filter((photo) => photo.wallId === wall.id),
        detection,
        designSuggestions: detection?.designSuggestions ?? [],
      };
    }),
    otherPhotos: views.filter((photo) => photo.wallId == null),
  };
}

async function persistProjectIntake(
  db: Database,
  project: typeof flipProjects.$inferSelect,
  intake: FlipIntakePreferences,
): Promise<void> {
  await saveStoredFlipIntake(project.userId, project.id, intake);
  const detections = await db
    .select({ id: flipWallDetections.id, notes: flipWallDetections.notes })
    .from(flipWallDetections)
    .where(eq(flipWallDetections.projectId, project.id));
  for (const detection of detections) {
    await db
      .update(flipWallDetections)
      .set({ notes: withFlipIntakeNote(Array.isArray(detection.notes) ? detection.notes : [], intake) })
      .where(eq(flipWallDetections.id, detection.id));
  }
  if (project.designId != null) {
    const [design] = await db
      .select({ id: kitchenDesigns.id, roomData: kitchenDesigns.roomData })
      .from(kitchenDesigns)
      .where(eq(kitchenDesigns.id, project.designId))
      .limit(1);
    if (design) {
      const current =
        design.roomData && typeof design.roomData === "object"
          ? (design.roomData as Record<string, unknown>)
          : {};
      await db
        .update(kitchenDesigns)
        .set({
          roomData: {
            ...current,
            isAda: intake.isAda,
            refaceMaterialId: intake.refaceMaterialId,
            flipIntake: intake,
          },
        })
        .where(eq(kitchenDesigns.id, design.id));
    }
  }
}

type FlipPricingViewer = {
  role?: string | null;
  pricingTier?: unknown;
} | null | undefined;

/**
 * Homeowners never receive a client-supplied trade tier. Admins may preview
 * another tier; every other viewer stays on resolveStorefrontTier(user).
 */
function resolveFlipViewerTier(
  user: FlipPricingViewer,
  override?: PricingTier | null,
): PricingTier {
  if (user?.role === "admin" && override) return normalizeTier(override);
  return resolveStorefrontTier(user);
}

async function loadFlipTierMarkupBps(): Promise<Partial<TierMarkupBps>> {
  try {
    const settings = await getPricingSettings();
    return {
      homeownerMarkupBps: Number(settings.homeownerMarkupBps),
      contractorMarkupBps: Number(settings.contractorMarkupBps),
      wholesaleMarkupBps: Number(settings.wholesaleMarkupBps),
    };
  } catch {
    return {};
  }
}

async function resolveFlipQuotePricingForViewer(
  user: FlipPricingViewer,
  override?: PricingTier | null,
): Promise<{
  pricingTier: PricingTier;
  tierMarkupBps: Partial<TierMarkupBps>;
  pricingConfig: FlipPricingConfig;
}> {
  return {
    pricingTier: resolveFlipViewerTier(user, override),
    tierMarkupBps: await loadFlipTierMarkupBps(),
    pricingConfig: await loadFlipPricingConfig(),
  };
}

function quoteWallsFromView(
  walls: Array<{
    id: number;
    label: string;
    kind: string;
    lengthIn: number | null;
    sortOrder: number;
    detection: FlipWallDetection | null;
  }>,
  ceilingHeightIn: number | null,
): FlipQuoteWall[] {
  return walls.map((wall) => ({
    id: wall.id,
    label: wall.label,
    kind: wall.kind,
    lengthIn: wall.lengthIn,
    sortOrder: wall.sortOrder,
    ceilingHeightIn: wall.detection?.ceilingHeightIn ?? ceilingHeightIn,
    items: (wall.detection?.items ?? []).map((item) => ({
      id: item.id,
      kind: item.kind,
      label: item.label,
      leftIn: item.leftIn,
      widthIn: item.widthIn,
      heightIn: item.heightIn,
      bottomIn: item.bottomIn,
      needsInput: item.needsInput,
      needsInputReason: item.needsInputReason,
      fronts: item.fronts,
    })),
  }));
}

async function deletePhotoObjects(db: Database, photos: Array<typeof flipPhotos.$inferSelect>): Promise<number[]> {
  const removedIds: number[] = [];
  for (const photo of photos) {
    // The object is private. Delete it first; a failed storage call leaves the
    // row available so the customer can retry instead of silently stranding it.
    await storageDeleteFromBucket(PRIVATE_BUCKET, photo.storageKey);
    await db.delete(flipPhotos).where(eq(flipPhotos.id, photo.id));
    removedIds.push(photo.id);
  }
  return removedIds;
}

function decodeBase64Image(value: string): Buffer {
  const comma = value.indexOf(",");
  const raw = (comma >= 0 ? value.slice(comma + 1) : value).replace(/\s+/g, "");
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This photo could not be read." });
  }
  const buffer = Buffer.from(raw, "base64");
  if (buffer.length === 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This photo is empty." });
  }
  if (buffer.length > MAX_PHOTO_BYTES) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This photo is too large. Choose one under 15 MB." });
  }
  return buffer;
}

/**
 * Phase 1 has no reface supplier and no real reface prices, so this guard is
 * deliberately false. Phase 4 replaces the body with a database check for an
 * active supplier and real prices; the switch and checkout paths do not change.
 */
export async function loadFlipRefaceReadiness(): Promise<{ ready: boolean; reason: string }> {
  return {
    ready: false,
    reason: "Reface has no door supplier or real prices loaded yet. Reface can only be tested with sample prices.",
  };
}

async function adminSettingsView(db: Database, user: { openId?: string | null; email?: string | null }) {
  const settings = await loadFlipSettings(db);
  const readiness = await loadFlipRefaceReadiness();
  const testerRows = await db
    .select({
      userId: flipTesters.userId,
      email: flipTesters.email,
      name: users.name,
      createdAt: flipTesters.createdAt,
      addedByUserId: flipTesters.addedByUserId,
    })
    .from(flipTesters)
    .leftJoin(users, eq(users.id, flipTesters.userId))
    .orderBy(desc(flipTesters.createdAt));
  return {
    featureState: settings.featureState,
    refaceState: settings.refaceState,
    updatedAt: settings.updatedAt,
    refaceReady: readiness.ready,
    refaceReason: readiness.reason,
    isOwner: isOwnerIdentity({ openId: user.openId ?? "", email: user.email ?? null }),
    testers: testerRows.map((row) => ({
      userId: row.userId,
      email: row.email,
      name: row.name ?? null,
      createdAt: row.createdAt,
      addedByUserId: row.addedByUserId ?? null,
    })),
  };
}

export const flipMyKitchenRouter = router({
  /**
   * Public visibility check for the Home entry and the feature route. Off is
   * hidden from everyone. Test requires the logged-in owner or an owner-added
   * tester. On is visible to all; signed-out shoppers are asked to sign in
   * before a project can be created.
   */
  access: publicProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) {
      return {
        featureState: "off" as FlipFeatureState,
        refaceState: "off" as FlipFeatureState,
        canUseFeature: false,
        canUseReface: false,
        testLabel: false,
        testAudience: false,
        isOwner: false,
        isTester: false,
        authenticated: Boolean(ctx.user),
      };
    }
    const result = await accessFor(db, ctx.user);
    return {
      featureState: result.settings.featureState,
      refaceState: result.settings.refaceState,
      canUseFeature: result.access.canUseFeature,
      canUseReface: result.access.canUseReface,
      testLabel: result.access.testLabel,
      testAudience: result.access.testAudience,
      isOwner: result.owner,
      isTester: result.tester,
      authenticated: Boolean(ctx.user),
    };
  }),

  adminBenchmarkSummary: adminProcedure.query(async () => {
    return getFlipBenchmarkSummary();
  }),

  runAdminBenchmark: adminProcedure
    .input(
      z
        .object({
          mode: z.enum(["calibration_regression", "live_vision"]).optional(),
        })
        .optional(),
    )
    .mutation(async ({ input }) => {
      const mode: FlipBenchmarkMode = input?.mode ?? "calibration_regression";
      try {
        return await runFlipBenchmark(mode);
      } catch (error) {
        const message = error instanceof Error ? error.message : "The Flip benchmark could not run.";
        throw new TRPCError({
          code: /GEMINI_API_KEY|live_vision/i.test(message) ? "PRECONDITION_FAILED" : "INTERNAL_SERVER_ERROR",
          message,
        });
      }
    }),

  /** The blind pictures, without their answers. */
  adminBlindPictures: adminProcedure.query(() =>
    loadFlipBlindPictures().map(({ kitchen, shot }, index) => ({ index, kitchen, shot })),
  ),

  runAdminBlindPicture: adminProcedure
    .input(z.object({ index: z.number().int().min(0).max(199), measured: z.boolean().optional() }))
    .mutation(async ({ input }) => {
      try {
        return await runFlipBlindPicture(input.index, input.measured === true);
      } catch (error) {
        const message = error instanceof Error ? error.message : "This picture could not be read.";
        throw new TRPCError({ code: /GEMINI_API_KEY/.test(message) ? "PRECONDITION_FAILED" : "INTERNAL_SERVER_ERROR", message });
      }
    }),

  adminProjectPriceCompare: adminProcedure
    .input(
      z
        .object({
          limit: z.number().int().positive().max(50).optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      const limit = input?.limit ?? 20;
      const projects = await db
        .select()
        .from(flipProjects)
        .orderBy(desc(flipProjects.updatedAt), desc(flipProjects.id))
        .limit(limit);
      if (projects.length === 0) return { projects: [] };
      const projectIds = projects.map((project) => project.id);
      const [walls, items, detections] = await Promise.all([
        db
          .select()
          .from(flipWalls)
          .where(inArray(flipWalls.projectId, projectIds))
          .orderBy(asc(flipWalls.sortOrder), asc(flipWalls.id)),
        db
          .select()
          .from(flipDetectedItems)
          .where(inArray(flipDetectedItems.projectId, projectIds))
          .orderBy(asc(flipDetectedItems.wallId), asc(flipDetectedItems.sortOrder), asc(flipDetectedItems.id)),
        db
          .select()
          .from(flipWallDetections)
          .where(inArray(flipWallDetections.projectId, projectIds)),
      ]);
      return {
        projects: projects.map((project) => {
          const projectWalls = walls.filter((wall) => wall.projectId === project.id);
          const projectItems = items.filter((item) => item.projectId === project.id);
          const projectDetections = detections
            .filter((detection) => detection.projectId === project.id)
            .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
          return summarizeFlipProjectPriceCompare({
            projectId: project.id,
            name: project.name,
            status: project.status,
            isTest: project.isTest,
            updatedAt: project.updatedAt,
            ceilingHeightIn: numeric(project.ceilingHeightIn),
            promptVersion: projectDetections[0]?.promptVersion ?? null,
            walls: projectWalls.map((wall) => ({
              id: wall.id,
              label: wall.label,
              kind: wall.kind,
              lengthIn: numeric(wall.lengthIn),
              sortOrder: wall.sortOrder,
              items: projectItems
                .filter((item) => item.wallId === wall.id)
                .map((item) => ({
                  id: item.id,
                  kind: item.kind,
                  label: item.label,
                  leftIn: numeric(item.leftIn),
                  widthIn: numeric(item.widthIn),
                  heightIn: numeric(item.heightIn),
                  bottomIn: numeric(item.bottomIn),
                  needsInput: item.needsInput,
                  needsInputReason: item.needsInputReason,
                  fronts: item.fronts,
                })),
            })),
          });
        }),
      };
    }),

  admin: router({
    get: adminProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      return adminSettingsView(db, ctx.user);
    }),

    setFeatureState: adminProcedure
      .input(z.object({ state: featureStateInput }))
      .mutation(async ({ ctx, input }) => {
        requireOwner(ctx.user);
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await ensureFlipSettingsRow(db);
        const current = await loadFlipSettings(db);
        let nextReface = clampFlipRefaceForFeature(input.state, current.refaceState);
        if (nextReface === "on") {
          const readiness = await loadFlipRefaceReadiness();
          if (!readiness.ready) nextReface = "off";
        }
        await db
          .update(flipFeatureSettings)
          .set({
            featureState: input.state,
            refaceState: nextReface,
            updatedByUserId: ctx.user.id,
          })
          .where(eq(flipFeatureSettings.id, current.id));
        return adminSettingsView(db, ctx.user);
      }),

    setRefaceState: adminProcedure
      .input(z.object({ state: featureStateInput }))
      .mutation(async ({ ctx, input }) => {
        requireOwner(ctx.user);
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await ensureFlipSettingsRow(db);
        const current = await loadFlipSettings(db);
        if (input.state !== "off" && current.featureState === "off") {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Turn on Flip My Kitchen before turning on Reface.",
          });
        }
        if (input.state === "on") {
          if (current.featureState !== "on") {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: "Reface can only go live while Flip My Kitchen is On.",
            });
          }
          const readiness = await loadFlipRefaceReadiness();
          if (!readiness.ready) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: readiness.reason,
            });
          }
        }
        await db
          .update(flipFeatureSettings)
          .set({
            refaceState: input.state,
            updatedByUserId: ctx.user.id,
          })
          .where(eq(flipFeatureSettings.id, current.id));
        return adminSettingsView(db, ctx.user);
      }),

    addTester: adminProcedure
      .input(z.object({ email: z.string().trim().email().max(320) }))
      .mutation(async ({ ctx, input }) => {
        requireOwner(ctx.user);
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        const email = input.email.trim().toLowerCase();
        const [account] = await db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(or(eq(users.emailLower, email), eq(users.email, input.email.trim())))
          .limit(1);
        if (!account) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "That person needs an account before you can add them as a tester.",
          });
        }
        const [existing] = await db
          .select({ id: flipTesters.id })
          .from(flipTesters)
          .where(eq(flipTesters.userId, account.id))
          .limit(1);
        if (!existing) {
          await db.insert(flipTesters).values({
            userId: account.id,
            email,
            addedByUserId: ctx.user.id,
          });
        }
        return adminSettingsView(db, ctx.user);
      }),

    removeTester: adminProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        requireOwner(ctx.user);
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await db.delete(flipTesters).where(eq(flipTesters.userId, input.userId));
        return adminSettingsView(db, ctx.user);
      }),
  }),

  projects: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      await assertCanUseFeature(db, ctx.user);
      const rows = await db
        .select()
        .from(flipProjects)
        .where(eq(flipProjects.userId, ctx.user.id))
        .orderBy(desc(flipProjects.updatedAt), desc(flipProjects.id));
      return Promise.all(
        rows.map(async (row) => {
          const intake = await loadStoredFlipIntake({ userId: row.userId, projectId: row.id });
          return projectView(row, intake);
        }),
      );
    }),

    create: protectedProcedure
      .input(
        z
          .object({
            name: z.string().trim().min(1).max(160).optional(),
            ...flipIntakeFields,
            ...flipLayoutFields,
          })
          .optional(),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        const { settings } = await assertCanUseFeature(db, ctx.user);
        const name = input?.name?.trim() || "My kitchen";
        const intake = resolveFlipIntake(FLIP_DEFAULT_INTAKE, input);
        const projectId = await db.transaction(async (tx) => {
          const result = await tx.insert(flipProjects).values({
            userId: ctx.user.id,
            name,
            status: "draft",
            isTest: settings.featureState === "test",
          });
          const id = Number((result as unknown as [{ insertId: number }])[0].insertId);
          if (!Number.isFinite(id) || id <= 0) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "The Flip My Kitchen project could not be created.",
            });
          }
          await tx.insert(flipWalls).values(
            FLIP_DEFAULT_WALLS.map((wall, index) => ({
              projectId: id,
              sortOrder: index,
              label: wall.label,
              kind: persistFlipWallKind(wall.kind),
            })),
          );
          return id;
        });
        await saveStoredFlipIntake(ctx.user.id, projectId, intake);
        const layout = resolveFlipStoredLayout(
          { kitchenShape: null, wallConnections: [] },
          input,
        );
        await saveStoredFlipLayout(ctx.user.id, projectId, layout);
        return { id: projectId, ...flipIntakeView(intake), ...layout };
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          name: z.string().trim().min(1).max(160).optional(),
          ceilingHeightIn: z.number().positive().max(240).nullable().optional(),
          ...flipIntakeFields,
          ...flipLayoutFields,
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.id);
        const stored = await loadStoredFlipIntake({ userId: project.userId, projectId: project.id });
        const intake = resolveFlipIntake(stored, input);
        const storedLayout = await loadStoredFlipLayout({ userId: project.userId, projectId: project.id });
        const layout = resolveFlipStoredLayout(storedLayout, input);
        await saveStoredFlipLayout(project.userId, project.id, layout);
        await db
          .update(flipProjects)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.ceilingHeightIn !== undefined
              ? { ceilingHeightIn: input.ceilingHeightIn == null ? null : input.ceilingHeightIn.toFixed(3) }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(flipProjects.id, project.id));
        const fresh = await ownedProject(db, ctx.user.id, project.id);
        await persistProjectIntake(db, fresh, intake);
        return loadProjectView(db, fresh);
      }),

    get: protectedProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          pricingTier: flipPricingTierInput.optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.id);
        const view = await loadProjectView(db, project);
        const pricing = await resolveFlipQuotePricingForViewer(ctx.user, input.pricingTier);
        const quote = buildFlipSideBySideQuote({
          projectId: project.id,
          name: project.name,
          ceilingHeightIn: view.project.ceilingHeightIn,
          isAda: view.project.isAda,
          goal: view.project.goal,
          roomType: view.project.roomType,
          refaceMaterialId: view.project.refaceMaterialId,
          walls: quoteWallsFromView(view.walls, view.project.ceilingHeightIn),
          pricingTier: pricing.pricingTier,
          tierMarkupBps: pricing.tierMarkupBps,
          pricingConfig: pricing.pricingConfig,
          kitchenShape: view.project.kitchenShape,
          wallConnections: view.project.wallConnections,
        });
        return {
          ...view,
          pricingTier: pricing.pricingTier,
          quote,
        };
      }),

    save: protectedProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          name: z.string().trim().min(1).max(160).optional(),
          ceilingHeightIn: z.number().positive().max(240).nullable().optional(),
          ...flipIntakeFields,
          ...flipLayoutFields,
          walls: z
            .array(
              z.object({
                id: z.number().int().positive(),
                label: z.string().trim().min(1).max(120),
                kind: wallKindInput,
                lengthIn: z.number().positive().max(1200).nullable().optional(),
                tapeConfirmed: z.boolean(),
              }),
            )
            .min(1)
            .max(MAX_WALLS),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.id);
        const existingWalls = await db
          .select()
          .from(flipWalls)
          .where(eq(flipWalls.projectId, project.id));
        const existingIds = new Set(existingWalls.map((wall) => wall.id));
        const seen = new Set<number>();
        for (const wall of input.walls) {
          if (!existingIds.has(wall.id)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "One of these walls is not part of the project." });
          }
          if (seen.has(wall.id)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "A wall was sent twice." });
          }
          seen.add(wall.id);
          if (wall.tapeConfirmed && !wall.lengthIn) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Enter a tape measurement for ${wall.label} before checking it.`,
            });
          }
        }
        const now = new Date();
        const storedIntake = await loadStoredFlipIntake({ userId: project.userId, projectId: project.id });
        const intake = resolveFlipIntake(storedIntake, input);
        const storedLayout = await loadStoredFlipLayout({ userId: project.userId, projectId: project.id });
        const layout = resolveFlipStoredLayout(storedLayout, input);
        await saveStoredFlipLayout(project.userId, project.id, layout);
        await db.transaction(async (tx) => {
          await tx
            .update(flipProjects)
            .set({
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.ceilingHeightIn !== undefined
                ? { ceilingHeightIn: input.ceilingHeightIn == null ? null : input.ceilingHeightIn.toFixed(3) }
                : {}),
              updatedAt: now,
            })
            .where(eq(flipProjects.id, project.id));
          for (let index = 0; index < input.walls.length; index += 1) {
            const wall = input.walls[index]!;
            const resolvedKind = resolveFlipWallKind(wall.kind, wall.label);
            await tx
              .update(flipWalls)
              .set({
                sortOrder: index,
                label: persistFlipWallLabel(resolvedKind, wall.label),
                kind: persistFlipWallKind(resolvedKind),
                lengthIn: wall.lengthIn == null ? null : wall.lengthIn.toFixed(3),
                tapeConfirmed: wall.tapeConfirmed,
                tapeConfirmedByUserId: wall.tapeConfirmed ? ctx.user.id : null,
                tapeConfirmedAt: wall.tapeConfirmed ? now : null,
                updatedAt: now,
              })
              .where(and(eq(flipWalls.id, wall.id), eq(flipWalls.projectId, project.id)));
          }
        });
        const fresh = await ownedProject(db, ctx.user.id, project.id);
        await persistProjectIntake(db, fresh, intake);
        return loadProjectView(db, fresh);
      }),

    detectWall: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          wallId: z.number().int().positive(),
          kitchenShape: flipKitchenShapeInput.optional(),
          ...flipIntakeFields,
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.projectId);
        const wall = await ownedWall(db, project.id, input.wallId);
        const suppliedWallLength = tapeConfirmedFlipDetectionLengthIn(wall);
        const savedWallLength = numeric(wall.lengthIn);
        const [photo] = await db
          .select()
          .from(flipPhotos)
          .where(
            and(
              eq(flipPhotos.projectId, project.id),
              eq(flipPhotos.wallId, wall.id),
              eq(flipPhotos.kind, "wall"),
            ),
          )
          .orderBy(desc(flipPhotos.createdAt), desc(flipPhotos.id))
          .limit(1);
        if (!photo) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `Add a photo for ${wall.label} before detecting it.`,
          });
        }
        const projectCeiling = numeric(project.ceilingHeightIn);
        const storedIntake = await loadStoredFlipIntake({
          userId: project.userId,
          projectId: project.id,
        });
        const intake = resolveFlipIntake(storedIntake, input);
        await persistProjectIntake(db, project, intake);
        const storedLayout = await loadStoredFlipLayout({ userId: project.userId, projectId: project.id });
        const layout = resolveFlipStoredLayout(storedLayout, input);
        if (layout.kitchenShape !== storedLayout.kitchenShape) await saveStoredFlipLayout(project.userId, project.id, layout);
        let prepared: FlipPreparedDetection;
        try {
          let response: Response;
          try {
            response = await storageFetchObject(photo.storageKey);
          } catch {
            throw new Error("flip-storage: the private wall photo could not be read");
          }
          if (!response.ok) throw new Error(`flip-storage: storage returned ${response.status}`);
          const bytes = Buffer.from(await response.arrayBuffer());
          if (bytes.length === 0) throw new Error("The wall photo is empty.");
          const imageDataUrl = `data:${photo.mimeType || "image/jpeg"};base64,${bytes.toString("base64")}`;
          const reading = await detectFlipWallWithAi({
            kitchenShape: layout.kitchenShape,
            imageDataUrl,
            wallLabel: wall.label,
            wallKind: resolveFlipWallKind(wall.kind, wall.label),
            wallLengthIn: suppliedWallLength ?? undefined,
            segmentationWallLengthIn:
              savedWallLength != null && savedWallLength > 0 ? savedWallLength : undefined,
            ceilingHeightIn: projectCeiling,
            imageWidth: photo.width,
            imageHeight: photo.height,
          });
          const ai = { ...reading, adjacentWalls: flipReturnWallsForShape(reading.adjacentWalls ?? [], layout.kitchenShape) };
          prepared = buildFlipWallDetection(ai, {
            wallLengthIn: suppliedWallLength ?? undefined,
            suppliedCeilingHeightIn: projectCeiling,
            isAda: intake.isAda,
            tapeConfirmed: wall.tapeConfirmed,
          });
          prepared = {
            ...prepared,
            notes: withFlipIntakeNote(prepared.notes, intake),
          };
        } catch (error) {
          console.error("Flip My Kitchen wall detection failed", {
            projectId: project.id,
            wallId: wall.id,
            error: error instanceof Error ? error.message : String(error),
          });
          const message = userFacingDetectionError(error);
          await recordDetectionFailure(db, {
            projectId: project.id,
            wallId: wall.id,
            photoId: photo.id,
            tapeLengthIn: suppliedWallLength,
            ceilingHeightIn: projectCeiling,
            message,
          });
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message });
        }
        await replaceWallDetection(db, {
          projectId: project.id,
          wallId: wall.id,
          photoId: photo.id,
          prepared,
        });
        const estimatedLength =
          prepared.estimatedWallLengthIn != null && prepared.estimatedWallLengthIn > 0
            ? prepared.estimatedWallLengthIn
            : prepared.tapeLengthIn;
        if (!wall.tapeConfirmed && estimatedLength != null && estimatedLength > 0) {
          await db
            .update(flipWalls)
            .set({
              lengthIn: estimatedLength.toFixed(3),
              tapeConfirmed: false,
              tapeConfirmedByUserId: null,
              tapeConfirmedAt: null,
              updatedAt: new Date(),
            })
            .where(and(eq(flipWalls.id, wall.id), eq(flipWalls.projectId, project.id)));
        }
        await populateAdjacentFlipWallsFromWidePhoto(db, {
          projectId: project.id,
          primaryWallId: wall.id,
          photoId: photo.id,
          adjacentWalls: prepared.adjacentWalls,
          kitchenShape: layout.kitchenShape,
        });
        const fresh = await ownedProject(db, ctx.user.id, project.id);
        const view = await loadProjectView(db, fresh);
        return {
          ...view,
          adjacentWalls: prepared.adjacentWalls,
          cornerAngles: prepared.adjacentWalls.map((adjacent) => adjacent.cornerAngleDeg),
          isAngleShot: prepared.isAngleShot,
          cameraAngle: prepared.cameraAngle,
          angleWarning: prepared.angleWarning,
          angleShotReason: prepared.angleShotReason,
          warnings: prepared.warnings,
          detectionSummary: flipDetectionSummary(prepared, prepared.designSuggestions),
          designSuggestions: prepared.designSuggestions,
        };
      }),

    saveDetection: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          wallId: z.number().int().positive(),
          items: z
            .array(
              z.object({
                id: z.number().int().positive().optional(),
                kind: z.enum(FLIP_ITEM_KINDS),
                label: z.string().trim().min(1).max(160),
                leftIn: z.number().min(0).max(1200).nullable(),
                widthIn: z.number().positive().max(1200).nullable(),
                heightIn: z.number().positive().max(240).nullable(),
                bottomIn: z.number().min(0).max(240).nullable(),
                needsInput: z.boolean(),
                needsInputReason: z.string().trim().max(500).nullable().optional(),
                tapeConfirmed: z.boolean(),
                fronts: z
                  .array(
                    z.object({
                      uid: z.string().trim().min(1).max(80),
                      kind: z.enum(FLIP_FRONT_KINDS),
                      label: z.string().trim().min(1).max(80),
                      widthIn: z.number().positive().max(240).nullable(),
                      heightIn: z.number().positive().max(240).nullable(),
                      needsInput: z.boolean(),
                      needsInputReason: z.string().trim().max(400).nullable().optional(),
                      tapeConfirmed: z.boolean(),
                    }),
                  )
                  .max(MAX_FLIP_FRONTS_PER_CABINET),
              }),
            )
            .max(MAX_FLIP_ITEMS_PER_WALL),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.projectId);
        const wall = await ownedWall(db, project.id, input.wallId);
        const [detection] = await db
          .select()
          .from(flipWallDetections)
          .where(eq(flipWallDetections.wallId, wall.id))
          .limit(1);
        if (!detection || detection.status !== "complete") {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Detect this wall before correcting its layout.",
          });
        }
        const existingItems = await db
          .select()
          .from(flipDetectedItems)
          .where(eq(flipDetectedItems.wallId, wall.id));
        const existingById = new Map(existingItems.map((item) => [item.id, item]));
        const seenIds = new Set<number>();
        const rows: Array<{
          id?: number;
          kind: FlipItemKind;
          label: string;
          leftIn: string | null;
          widthIn: string | null;
          heightIn: string | null;
          bottomIn: string | null;
          aiLeftIn: string | null;
          aiWidthIn: string | null;
          aiHeightIn: string | null;
          aiBottomIn: string | null;
          confidence: string;
          source: "ai" | "customer";
          needsInput: boolean;
          needsInputReason: string | null;
          tapeConfirmed: boolean;
          fronts: FlipFront[];
          notes: string | null;
          bbox: FlipBoundingBox | null;
        }> = [];

        for (const item of input.items) {
          let existing: FlipDetectedItemRow | undefined;
          if (item.id != null) {
            if (seenIds.has(item.id)) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "An item was sent twice." });
            }
            existing = existingById.get(item.id);
            if (!existing) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: "One detected item no longer exists. Reload the layout and try again.",
              });
            }
            seenIds.add(item.id);
          }
          const existingFronts = new Map(
            (Array.isArray(existing?.fronts) ? (existing!.fronts as FlipFront[]) : []).map((front) => [front.uid, front]),
          );
          const frontUids = new Set<string>();
          const isCabinet = (FLIP_CABINET_KINDS as readonly string[]).includes(item.kind);
          const fronts: FlipFront[] = isCabinet
            ? item.fronts.map((front) => {
                if (frontUids.has(front.uid)) {
                  throw new TRPCError({ code: "BAD_REQUEST", message: "A door or drawer front was sent twice." });
                }
                frontUids.add(front.uid);
                const prior = existingFronts.get(front.uid);
                const missingSize = front.widthIn == null || front.heightIn == null;
                const needsInput = front.needsInput || missingSize;
                const reason = needsInput
                  ? sanitizeReason(front.needsInputReason) ??
                    (missingSize ? "Enter the width and height." : "Check this front.")
                  : null;
                return {
                  uid: front.uid,
                  kind: front.kind as FlipFrontKind,
                  label: front.label,
                  widthIn: front.widthIn,
                  heightIn: front.heightIn,
                  aiWidthIn: prior?.aiWidthIn ?? null,
                  aiHeightIn: prior?.aiHeightIn ?? null,
                  confidence: prior?.confidence ?? 1,
                  source: prior ? prior.source ?? "ai" : "customer",
                  needsInput,
                  needsInputReason: reason,
                  tapeConfirmed: front.tapeConfirmed,
                  bbox: prior?.bbox ?? null,
                };
              })
            : [];
          const missingGeometry =
            item.leftIn == null || item.widthIn == null || item.heightIn == null;
          const needsInput = item.needsInput || item.kind === "unknown" || missingGeometry;
          const needsInputReason = needsInput
            ? sanitizeReason(item.needsInputReason) ??
              (missingGeometry
                ? "Enter the left position, width and height."
                : "Check this item.")
            : null;
          rows.push({
            ...(existing ? { id: existing.id } : {}),
            kind: item.kind,
            label: item.label,
            leftIn: decimalOrNull(item.leftIn),
            widthIn: decimalOrNull(item.widthIn),
            heightIn: decimalOrNull(item.heightIn),
            bottomIn: decimalOrNull(item.bottomIn),
            aiLeftIn: existing ? decimalOrNull(numeric(existing.aiLeftIn)) : null,
            aiWidthIn: existing ? decimalOrNull(numeric(existing.aiWidthIn)) : null,
            aiHeightIn: existing ? decimalOrNull(numeric(existing.aiHeightIn)) : null,
            aiBottomIn: existing ? decimalOrNull(numeric(existing.aiBottomIn)) : null,
            confidence: existing ? confidenceString(numeric(existing.confidence) ?? 0) : "1.0000",
            source: existing ? existing.source : "customer",
            needsInput,
            needsInputReason,
            tapeConfirmed: item.tapeConfirmed,
            fronts,
            notes: existing?.notes ?? null,
            bbox: existing?.bbox ?? null,
          });
        }

        const now = new Date();
        await db.transaction(async (tx) => {
          await tx.delete(flipDetectedItems).where(eq(flipDetectedItems.wallId, wall.id));
          if (rows.length > 0) {
            await tx.insert(flipDetectedItems).values(
              rows.map((row, index) => ({
                projectId: project.id,
                wallId: wall.id,
                detectionId: detection.id,
                sortOrder: index,
                kind: row.kind,
                label: row.label,
                leftIn: row.leftIn,
                widthIn: row.widthIn,
                heightIn: row.heightIn,
                bottomIn: row.bottomIn,
                aiLeftIn: row.aiLeftIn,
                aiWidthIn: row.aiWidthIn,
                aiHeightIn: row.aiHeightIn,
                aiBottomIn: row.aiBottomIn,
                confidence: row.confidence,
                source: row.source,
                needsInput: row.needsInput,
                needsInputReason: row.needsInputReason,
                tapeConfirmed: row.tapeConfirmed,
                fronts: row.fronts,
                notes: row.notes,
                bbox: row.bbox,
              })),
            );
          }
          await tx
            .update(flipWallDetections)
            .set({ updatedAt: now })
            .where(eq(flipWallDetections.id, detection.id));
          await tx
            .update(flipProjects)
            .set({ updatedAt: now })
            .where(eq(flipProjects.id, project.id));
        });
        const fresh = await ownedProject(db, ctx.user.id, project.id);
        return loadProjectView(db, fresh);
      }),

    addWall: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          label: z.string().trim().min(1).max(120).optional(),
          kind: wallKindInput.optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.projectId);
        const existing = await db
          .select({ id: flipWalls.id, sortOrder: flipWalls.sortOrder })
          .from(flipWalls)
          .where(eq(flipWalls.projectId, project.id));
        if (existing.length >= MAX_WALLS) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `A Flip My Kitchen project can have up to ${MAX_WALLS} walls.` });
        }
        const kind: FlipWallKind = resolveFlipWallKind(input.kind ?? "other", input.label);
        const label = persistFlipWallLabel(
          kind,
          input.label?.trim() || defaultFlipWallLabel(kind, existing.length + 1),
        );
        const result = await db.insert(flipWalls).values({
          projectId: project.id,
          sortOrder: Math.max(-1, ...existing.map((wall) => wall.sortOrder)) + 1,
          label,
          kind: persistFlipWallKind(kind),
        });
        const id = Number((result as unknown as [{ insertId: number }])[0].insertId);
        const [wall] = await db.select().from(flipWalls).where(eq(flipWalls.id, id)).limit(1);
        if (!wall) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The wall could not be added." });
        await db.update(flipProjects).set({ updatedAt: new Date() }).where(eq(flipProjects.id, project.id));
        return wallView(wall);
      }),

    deleteWall: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), wallId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.projectId);
        await ownedWall(db, project.id, input.wallId);
        const photos = await db
          .select()
          .from(flipPhotos)
          .where(and(eq(flipPhotos.projectId, project.id), eq(flipPhotos.wallId, input.wallId)));
        await deletePhotoObjects(db, photos);
        await deleteWallDetection(db, input.wallId);
        await db.delete(flipWalls).where(and(eq(flipWalls.id, input.wallId), eq(flipWalls.projectId, project.id)));
        await db.update(flipProjects).set({ updatedAt: new Date() }).where(eq(flipProjects.id, project.id));
        return { ok: true as const };
      }),

    uploadPhoto: protectedProcedure
      .input(
        z.object({
          projectId: z.number().int().positive(),
          wallId: z.number().int().positive(),
          mimeType: z.string().max(64).optional(),
          fileBase64: z.string().min(16).max(22_000_000),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.projectId);
        await ownedWall(db, project.id, input.wallId);

        const source = decodeBase64Image(input.fileBase64);
        let processed: { data: Buffer; width: number; height: number };
        try {
          processed = await processFlipPhotoBuffer(source);
        } catch {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This photo could not be read. Choose a clear JPG, PNG, or WEBP photo.",
          });
        }
        const output = processed.data;

        const stored = await storagePut(
          `flip-my-kitchen/u${ctx.user.id}/p${project.id}/w${input.wallId}/${randomUUID()}.jpg`,
          output,
          "image/jpeg",
        );
        let photoId: number;
        try {
          const result = await db.insert(flipPhotos).values({
            projectId: project.id,
            wallId: input.wallId,
            kind: "wall",
            storageKey: stored.key,
            mimeType: "image/jpeg",
            sizeBytes: output.length,
            width: processed.width,
            height: processed.height,
          });
          photoId = Number((result as unknown as [{ insertId: number }])[0].insertId);
        } catch (error) {
          await storageDeleteFromBucket(PRIVATE_BUCKET, stored.key).catch(() => undefined);
          throw error;
        }

        // One straight-on photo per wall for Phase 1. Replace the previous
        // wall photo only after the replacement is safely saved.
        const prior = await db
          .select()
          .from(flipPhotos)
          .where(
            and(
              eq(flipPhotos.projectId, project.id),
              eq(flipPhotos.wallId, input.wallId),
              eq(flipPhotos.kind, "wall"),
            ),
          );
        const oldRows = prior.filter((photo) => photo.id !== photoId);
        for (const photo of oldRows) {
          await storageDeleteFromBucket(PRIVATE_BUCKET, photo.storageKey).catch(() => undefined);
          await db.delete(flipPhotos).where(eq(flipPhotos.id, photo.id));
        }
        // The AI boxes were measured against the replaced photo. Drop the
        // detection so it can never be attached to the wrong image.
        await deleteWallDetection(db, input.wallId);
        await db.update(flipProjects).set({ updatedAt: new Date() }).where(eq(flipProjects.id, project.id));

        const [saved] = await db.select().from(flipPhotos).where(eq(flipPhotos.id, photoId)).limit(1);
        if (!saved) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The photo could not be saved." });
        return photoView(saved);
      }),

    photoUrl: protectedProcedure
      .input(z.object({ photoId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const [row] = await db
          .select({
            photoId: flipPhotos.id,
            storageKey: flipPhotos.storageKey,
            projectUserId: flipProjects.userId,
          })
          .from(flipPhotos)
          .innerJoin(flipProjects, eq(flipProjects.id, flipPhotos.projectId))
          .where(eq(flipPhotos.id, input.photoId))
          .limit(1);
        if (!row || row.projectUserId !== ctx.user.id) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Photo not found." });
        }
        return { url: await storageGetSignedUrl(row.storageKey, 900) };
      }),

    deletePhoto: protectedProcedure
      .input(z.object({ photoId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const [row] = await db
          .select({
            photo: flipPhotos,
            projectUserId: flipProjects.userId,
          })
          .from(flipPhotos)
          .innerJoin(flipProjects, eq(flipProjects.id, flipPhotos.projectId))
          .where(eq(flipPhotos.id, input.photoId))
          .limit(1);
        if (!row || row.projectUserId !== ctx.user.id) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Photo not found." });
        }
        await storageDeleteFromBucket(PRIVATE_BUCKET, row.photo.storageKey);
        await db.delete(flipPhotos).where(eq(flipPhotos.id, row.photo.id));
        if (row.photo.kind === "wall" && row.photo.wallId != null) {
          await deleteWallDetection(db, row.photo.wallId);
        }
        await db.update(flipProjects).set({ updatedAt: new Date() }).where(eq(flipProjects.id, row.photo.projectId));
        return { ok: true as const };
      }),

    openDesigner: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.projectId);

        const [walls, photos, detections, detectedItems] = await Promise.all([
          db
            .select()
            .from(flipWalls)
            .where(eq(flipWalls.projectId, project.id))
            .orderBy(asc(flipWalls.sortOrder), asc(flipWalls.id)),
          db
            .select({
              id: flipPhotos.id,
              wallId: flipPhotos.wallId,
              kind: flipPhotos.kind,
            })
            .from(flipPhotos)
            .where(eq(flipPhotos.projectId, project.id)),
          db
            .select()
            .from(flipWallDetections)
            .where(eq(flipWallDetections.projectId, project.id)),
          db
            .select()
            .from(flipDetectedItems)
            .where(eq(flipDetectedItems.projectId, project.id))
            .orderBy(
              asc(flipDetectedItems.wallId),
              asc(flipDetectedItems.sortOrder),
              asc(flipDetectedItems.id),
            ),
        ]);
        const photoCountByWall = new Map<number, number>();
        const wallPhotoIdByWall = new Map<number, number>();
        for (const photo of photos) {
          if (photo.wallId == null) continue;
          photoCountByWall.set(photo.wallId, (photoCountByWall.get(photo.wallId) ?? 0) + 1);
          if (photo.kind === "wall" && !wallPhotoIdByWall.has(photo.wallId)) {
            wallPhotoIdByWall.set(photo.wallId, photo.id);
          }
        }
        const room = resolveFlipDesignerRoom(
          walls.map((wall) => ({
            ...wall,
            lengthIn: numeric(wall.lengthIn),
            photoCount: photoCountByWall.get(wall.id) ?? 0,
          })),
        );
        if (!room.ok) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: room.message,
          });
        }
        const { widthWall, depthWall, width, depth, photographedWalls } = room;
        let ceiling = numeric(project.ceilingHeightIn);
        if (ceiling == null) {
          const widthWallDetection =
            detections.find(
              (detection) =>
                widthWall != null &&
                detection.wallId === widthWall.id &&
                detection.status === "complete",
            ) ?? detections.find((detection) => detection.status === "complete");
          if (widthWallDetection) {
            const detectionWall = walls.find((wall) => wall.id === widthWallDetection.wallId);
            if (detectionWall) {
              const stale = detectionStaleReasons(
                widthWallDetection,
                detectionWall,
                project,
                wallPhotoIdByWall.get(detectionWall.id) ?? null,
              );
              const detectedCeiling = numeric(widthWallDetection.ceilingHeightIn);
              if (
                stale.length === 0 &&
                detectedCeiling != null &&
                detectedCeiling > 0
              ) {
                ceiling = detectedCeiling;
              }
            }
          }
        }

        const intake = await loadStoredFlipIntake({
          userId: project.userId,
          projectId: project.id,
          detectionNotes: detections.map((detection) => detection.notes),
        });
        const storedLayout = await loadStoredFlipLayout({
          userId: project.userId,
          projectId: project.id,
          detectionNotes: detections.map((detection) => detection.notes),
        });
        const layoutWalls: FlipDesignerSourceWall[] = [];
        for (const wall of photographedWalls) {
          const detection = detections.find(
            (row) => row.wallId === wall.id && row.status === "complete",
          );
          if (!detection) continue;
          const stale = detectionStaleReasons(
            detection,
            wall,
            project,
            wallPhotoIdByWall.get(wall.id) ?? null,
          );
          if (stale.length > 0) continue;
          layoutWalls.push({
            id: wall.id,
            kind: resolveFlipWallKind(wall.kind, wall.label),
            label: wall.label,
            lengthIn: numeric(wall.lengthIn),
            items: detectedItems
              .filter((item) => item.wallId === wall.id && item.detectionId === detection.id)
              .map((item) => ({
                id: item.id,
                kind: item.kind,
                label: item.label,
                leftIn: numeric(item.leftIn),
                widthIn: numeric(item.widthIn),
                heightIn: numeric(item.heightIn),
                bottomIn: numeric(item.bottomIn),
                needsInput: item.needsInput,
                aiLeftIn: numeric(item.aiLeftIn),
                aiWidthIn: numeric(item.aiWidthIn),
                bbox: item.bbox,
              })),
          });
        }
        const beyondShape = flipWallsBeyondShape(
          layoutWalls.map((wall) => ({ id: wall.id, kind: wall.kind, label: wall.label, hasPhoto: wallPhotoIdByWall.has(wall.id), items: wall.items })),
          storedLayout.kitchenShape,
        );
        const layout = buildFlipDesignerLayout({
          width,
          depth,
          ceilingHeightIn: ceiling,
          isAda: intake.isAda,
          flipIntake: intake,
          walls: layoutWalls.filter((wall) => !beyondShape.has(wall.id)),
          kitchenShape: storedLayout.kitchenShape,
          wallConnections: storedLayout.wallConnections,
        });
        const roomData = layout.roomData;
        const placedCabinets = layout.placedCabinets;

        if (project.designId != null) {
          const [existing] = await db
            .select({
              id: kitchenDesigns.id,
              isTest: kitchenDesigns.isTest,
              placedCabinets: kitchenDesigns.placedCabinets,
              roomData: kitchenDesigns.roomData,
            })
            .from(kitchenDesigns)
            .where(and(eq(kitchenDesigns.id, project.designId), eq(kitchenDesigns.userId, ctx.user.id)))
            .limit(1);
          if (existing) {
            if (
              flipDesignerLayoutNeedsRefresh({
                existingPlacedCabinets: existing.placedCabinets,
                existingRoomData: existing.roomData,
                nextDetectionKey: layout.detectionKey,
              })
            ) {
              await db
                .update(kitchenDesigns)
                .set({
                  roomData,
                  placedCabinets,
                  updatedAt: new Date(),
                })
                .where(and(eq(kitchenDesigns.id, existing.id), eq(kitchenDesigns.userId, ctx.user.id)));
            }
            return { designId: existing.id, isTest: existing.isTest };
          }
        }

        const design = await db.transaction(async (tx) => {
          const result = await tx.insert(kitchenDesigns).values({
            userId: ctx.user.id,
            affiliateId: project.affiliateId,
            name: project.isTest
              ? `[TEST] ${project.name}`.slice(0, 255)
              : project.name,
            roomData,
            placedCabinets,
            roomType: intake.roomType === "bathroom_vanity" ? "bathroom" : "kitchen",
            layoutSource: "flip-my-kitchen",
            isTest: project.isTest,
            flipProjectId: project.id,
          });
          const designId = Number((result as unknown as [{ insertId: number }])[0].insertId);
          if (!Number.isFinite(designId) || designId <= 0) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "The designer layout could not be created.",
            });
          }
          await tx
            .update(flipProjects)
            .set({ designId, status: "design_created", updatedAt: new Date() })
            .where(eq(flipProjects.id, project.id));
          return { designId, isTest: project.isTest };
        });
        return design;
      }),

    getQuote: protectedProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          pricingTier: flipPricingTierInput.optional(),
          ...flipIntakeFields,
        }),
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.id);
        const view = await loadProjectView(db, project);
        const intake = resolveFlipIntake(
          {
            isAda: view.project.isAda,
            goal: view.project.goal,
            roomType: view.project.roomType,
            refaceMaterialId: view.project.refaceMaterialId,
          },
          input,
        );
        const pricing = await resolveFlipQuotePricingForViewer(ctx.user, input.pricingTier);
        const walls = quoteWallsFromView(view.walls, view.project.ceilingHeightIn);
        const quote = buildFlipSideBySideQuote({
          projectId: project.id,
          name: project.name,
          ceilingHeightIn: view.project.ceilingHeightIn,
          isAda: intake.isAda,
          goal: intake.goal,
          roomType: intake.roomType,
          refaceMaterialId: intake.refaceMaterialId,
          walls,
          pricingTier: pricing.pricingTier,
          tierMarkupBps: pricing.tierMarkupBps,
          pricingConfig: pricing.pricingConfig,
          kitchenShape: view.project.kitchenShape,
          wallConnections: view.project.wallConnections,
        });
        return {
          ...quote,
          designerHandoff: buildFlipDesignerHandoff({
            projectId: project.id,
            ceilingHeightIn: view.project.ceilingHeightIn,
            isAda: intake.isAda,
            goal: intake.goal,
            roomType: intake.roomType,
            refaceMaterialId: intake.refaceMaterialId,
            walls,
            pricingTier: pricing.pricingTier,
            tierMarkupBps: pricing.tierMarkupBps,
            pricingConfig: pricing.pricingConfig,
            kitchenShape: view.project.kitchenShape,
            wallConnections: view.project.wallConnections,
          }),
        };
      }),

    getDesignerHandoff: protectedProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          mode: flipDesignerModeInput.optional(),
          pricingTier: flipPricingTierInput.optional(),
          ...flipIntakeFields,
        }),
      )
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.id);
        const view = await loadProjectView(db, project);
        const intake = resolveFlipIntake(
          {
            isAda: view.project.isAda,
            goal: view.project.goal,
            roomType: view.project.roomType,
            refaceMaterialId: view.project.refaceMaterialId,
          },
          input,
        );
        const pricing = await resolveFlipQuotePricingForViewer(ctx.user, input.pricingTier);
        return buildFlipDesignerHandoff({
          projectId: project.id,
          ceilingHeightIn: view.project.ceilingHeightIn,
          isAda: intake.isAda,
          goal: intake.goal,
          roomType: intake.roomType,
          refaceMaterialId: intake.refaceMaterialId,
          mode: input.mode,
          walls: quoteWallsFromView(view.walls, view.project.ceilingHeightIn),
          pricingTier: pricing.pricingTier,
          tierMarkupBps: pricing.tierMarkupBps,
          pricingConfig: pricing.pricingConfig,
          kitchenShape: view.project.kitchenShape,
          wallConnections: view.project.wallConnections,
        });
      }),

    getPricingConfig: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      await assertCanUseFeature(db, ctx.user);
      return loadFlipPricingConfig();
    }),

    updatePricingConfig: adminProcedure
      .input(
        z.object({
          refaceMarginPercent: z.number().min(0).max(80).optional(),
          refaceSupplierName: z.string().trim().min(1).max(120).optional(),
          newKitchenHomeownerMarkupPercent: z.number().min(0).max(200).optional(),
          newKitchenContractorMarginPercent: z.number().min(0).max(80).optional(),
          newKitchenSupplierName: z.string().trim().min(1).max(120).optional(),
          refaceMaterials: z.array(flipRefaceMaterialInput).max(40).optional(),
          defaultRefaceMaterialId: z.string().trim().min(1).max(80).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        requireOwner(ctx.user);
        return saveFlipPricingConfig(input);
      }),
  }),
});
