/**
 * Persist Flip kitchen shape and wall joints without a schema migration.
 *
 * Layout metadata lives in:
 *  - a private `layout.json` object under the existing flip-my-kitchen prefix;
 *  - kitchen_designs.roomData.flipLayout once a designer room exists;
 *  - a machine note on wall-detection JSON notes, stripped before the check
 *    screen sees the notes.
 */
import {
  isFlipKitchenShape,
  normalizeFlipWallConnections,
  readFlipLayoutFromNotes,
  type FlipKitchenShape,
  type FlipWallConnection,
} from "../../shared/flipWallGraph";
import { storageFetchObject, storageUploadExact } from "../storage";

export type FlipStoredLayout = {
  kitchenShape: FlipKitchenShape | null;
  wallConnections: FlipWallConnection[];
};

export const FLIP_DEFAULT_STORED_LAYOUT: FlipStoredLayout = {
  kitchenShape: null,
  wallConnections: [],
};

export function flipLayoutStorageKey(userId: number, projectId: number): string {
  return `flip-my-kitchen/u${userId}/p${projectId}/layout.json`;
}

export function readFlipLayoutFromRoomData(roomData: unknown): FlipStoredLayout | null {
  if (!roomData || typeof roomData !== "object") return null;
  const record = roomData as { flipLayout?: unknown; kitchenShape?: unknown; wallConnections?: unknown };
  const source =
    record.flipLayout && typeof record.flipLayout === "object"
      ? (record.flipLayout as { kitchenShape?: unknown; wallConnections?: unknown })
      : record;
  const kitchenShape = isFlipKitchenShape(source.kitchenShape) ? source.kitchenShape : null;
  const wallConnections = normalizeFlipWallConnections(
    Array.isArray(source.wallConnections) ? source.wallConnections : [],
  );
  if (!kitchenShape && wallConnections.length === 0) return null;
  return { kitchenShape, wallConnections };
}

export async function loadStoredFlipLayout(input: {
  userId: number;
  projectId: number;
  detectionNotes?: ReadonlyArray<readonly string[] | null | undefined>;
  roomData?: unknown;
}): Promise<FlipStoredLayout> {
  try {
    const response = await storageFetchObject(flipLayoutStorageKey(input.userId, input.projectId));
    if (response.ok) {
      const parsed = JSON.parse(await response.text()) as {
        kitchenShape?: unknown;
        wallConnections?: unknown;
      };
      return {
        kitchenShape: isFlipKitchenShape(parsed.kitchenShape) ? parsed.kitchenShape : null,
        wallConnections: normalizeFlipWallConnections(
          Array.isArray(parsed.wallConnections) ? parsed.wallConnections : [],
        ),
      };
    }
  } catch {
    // Storage may be unconfigured in local/unit environments. Fall through.
  }
  const fromRoom = readFlipLayoutFromRoomData(input.roomData);
  if (fromRoom) return fromRoom;
  for (const notes of input.detectionNotes ?? []) {
    const fromNotes = readFlipLayoutFromNotes(notes);
    if (fromNotes) return fromNotes;
  }
  return { ...FLIP_DEFAULT_STORED_LAYOUT, wallConnections: [] };
}

export async function saveStoredFlipLayout(
  userId: number,
  projectId: number,
  layout: FlipStoredLayout,
): Promise<void> {
  try {
    await storageUploadExact(
      flipLayoutStorageKey(userId, projectId),
      JSON.stringify({
        kitchenShape: layout.kitchenShape,
        wallConnections: layout.wallConnections,
      }),
      "application/json",
      { upsert: true },
    );
  } catch {
    // Detection notes and design roomData still carry the layout when
    // private storage is unavailable.
  }
}

export function resolveFlipStoredLayout(
  stored: FlipStoredLayout,
  patch?: { kitchenShape?: FlipKitchenShape | null; wallConnections?: readonly unknown[] | null },
): FlipStoredLayout {
  return {
    kitchenShape:
      patch?.kitchenShape === undefined
        ? stored.kitchenShape
        : isFlipKitchenShape(patch.kitchenShape)
          ? patch.kitchenShape
          : stored.kitchenShape,
    wallConnections:
      patch?.wallConnections === undefined
        ? stored.wallConnections
        : normalizeFlipWallConnections(patch.wallConnections),
  };
}
