/**
 * Persist Flip My Kitchen intake preferences without a schema migration.
 *
 * The project table has no JSON column, so preferences live in:
 *  - a private `intake.json` object under the existing flip-my-kitchen prefix;
 *  - kitchen_designs.roomData.flipIntake once a designer room exists;
 *  - a machine note on wall-detection JSON notes, stripped before the check
 *    screen sees the notes.
 */
import {
  FLIP_DEFAULT_INTAKE,
  mergeFlipIntake,
  normalizeFlipIntake,
  readFlipIntakeFromNotes,
  type FlipIntakePreferences,
} from "../../shared/flipIntake";
import {
  PRIVATE_BUCKET,
  storageFetchObject,
  storageUploadExact,
} from "../storage";

export function flipIntakeStorageKey(userId: number, projectId: number): string {
  return `flip-my-kitchen/u${userId}/p${projectId}/intake.json`;
}

export function readFlipIntakeFromRoomData(roomData: unknown): FlipIntakePreferences | null {
  if (!roomData || typeof roomData !== "object") return null;
  const record = roomData as {
    flipIntake?: unknown;
    isAda?: unknown;
    goal?: unknown;
    roomType?: unknown;
    refaceMaterialId?: unknown;
  };
  if (record.flipIntake && typeof record.flipIntake === "object") {
    return normalizeFlipIntake(record.flipIntake as Partial<FlipIntakePreferences>);
  }
  if (
    record.isAda === true ||
    record.goal != null ||
    record.roomType != null ||
    record.refaceMaterialId != null
  ) {
    return normalizeFlipIntake({
      isAda: record.isAda === true,
      goal: record.goal as FlipIntakePreferences["goal"] | undefined,
      roomType: record.roomType as FlipIntakePreferences["roomType"] | undefined,
      refaceMaterialId:
        typeof record.refaceMaterialId === "string" ? record.refaceMaterialId : undefined,
    });
  }
  return null;
}

export async function loadStoredFlipIntake(input: {
  userId: number;
  projectId: number;
  detectionNotes?: ReadonlyArray<readonly string[] | null | undefined>;
  roomData?: unknown;
}): Promise<FlipIntakePreferences> {
  try {
    const response = await storageFetchObject(flipIntakeStorageKey(input.userId, input.projectId));
    if (response.ok) {
      const parsed = JSON.parse(await response.text()) as Partial<FlipIntakePreferences>;
      return normalizeFlipIntake(parsed);
    }
  } catch {
    // Storage may be unconfigured in local/unit environments. Fall through.
  }
  const fromRoom = readFlipIntakeFromRoomData(input.roomData);
  if (fromRoom) return fromRoom;
  for (const notes of input.detectionNotes ?? []) {
    const fromNotes = readFlipIntakeFromNotes(notes);
    if (fromNotes) return fromNotes;
  }
  return { ...FLIP_DEFAULT_INTAKE };
}

export async function saveStoredFlipIntake(
  userId: number,
  projectId: number,
  intake: FlipIntakePreferences,
): Promise<void> {
  try {
    await storageUploadExact(
      flipIntakeStorageKey(userId, projectId),
      JSON.stringify(intake),
      "application/json",
      { upsert: true },
    );
  } catch {
    // Detection notes and design roomData still carry the preferences when
    // private storage is unavailable.
  }
}

export function resolveFlipIntake(
  stored: FlipIntakePreferences,
  patch?: Partial<FlipIntakePreferences> | null,
): FlipIntakePreferences {
  return mergeFlipIntake(stored, patch);
}
