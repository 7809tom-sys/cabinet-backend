/**
 * Flip My Kitchen Phase 3 intake preferences.
 *
 * These values travel on create/update/detect requests and responses. They are
 * stored in existing JSON metadata (design roomData and a private intake
 * object) so the project table needs no new columns.
 */

export const FLIP_GOALS = ["reface", "new_kitchen", "compare"] as const;
export type FlipGoal = (typeof FLIP_GOALS)[number];

export const FLIP_ROOM_TYPES = ["kitchen", "bathroom_vanity"] as const;
export type FlipRoomType = (typeof FLIP_ROOM_TYPES)[number];

export const FLIP_DESIGNER_MODES = ["reface", "new_construction"] as const;
export type FlipDesignerMode = (typeof FLIP_DESIGNER_MODES)[number];

/** ADA base/dishwasher box height. A 1.5 in countertop brings the finished top to 34 in. */
export const FLIP_ADA_BASE_HEIGHT_IN = 32.5;
export const FLIP_ADA_COUNTERTOP_THICKNESS_IN = 1.5;
export const FLIP_ADA_FINISHED_COUNTER_HEIGHT_IN = 34;
export const FLIP_STANDARD_BASE_HEIGHT_IN = 34.5;
export const FLIP_ADA_NOTICE = "Designed to ADA guidelines. Verify with local code.";

export const FLIP_INTAKE_NOTE_PREFIX = "__flipIntake:";
export const FLIP_DEFAULT_REFACE_MATERIAL_ID = "paint_grade_maple";

export type FlipIntakePreferences = {
  isAda: boolean;
  goal: FlipGoal;
  roomType: FlipRoomType;
  refaceMaterialId?: string | null;
};

export const FLIP_DEFAULT_INTAKE: FlipIntakePreferences = {
  isAda: false,
  goal: "compare",
  roomType: "kitchen",
  refaceMaterialId: FLIP_DEFAULT_REFACE_MATERIAL_ID,
};

export function isFlipGoal(value: unknown): value is FlipGoal {
  return typeof value === "string" && (FLIP_GOALS as readonly string[]).includes(value);
}

export function isFlipRoomType(value: unknown): value is FlipRoomType {
  return typeof value === "string" && (FLIP_ROOM_TYPES as readonly string[]).includes(value);
}

function cleanRefaceMaterialId(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().slice(0, 80);
  return trimmed || fallback;
}

export function normalizeFlipIntake(
  input?: Partial<FlipIntakePreferences> | null,
  fallback: FlipIntakePreferences = FLIP_DEFAULT_INTAKE,
): FlipIntakePreferences {
  const fallbackMaterialId = cleanRefaceMaterialId(
    fallback.refaceMaterialId,
    FLIP_DEFAULT_REFACE_MATERIAL_ID,
  );
  return {
    isAda: input?.isAda === true ? true : input?.isAda === false ? false : fallback.isAda,
    goal: isFlipGoal(input?.goal) ? input.goal : fallback.goal,
    roomType: isFlipRoomType(input?.roomType) ? input.roomType : fallback.roomType,
    refaceMaterialId:
      input?.refaceMaterialId === null
        ? fallbackMaterialId
        : cleanRefaceMaterialId(input?.refaceMaterialId, fallbackMaterialId),
  };
}

export function mergeFlipIntake(
  current: FlipIntakePreferences,
  patch?: Partial<FlipIntakePreferences> | null,
): FlipIntakePreferences {
  if (!patch) return current;
  return normalizeFlipIntake(
    {
      isAda: patch.isAda,
      goal: patch.goal,
      roomType: patch.roomType,
      refaceMaterialId: patch.refaceMaterialId,
    },
    current,
  );
}

export function flipAdaNotice(isAda: boolean): string | null {
  return isAda ? FLIP_ADA_NOTICE : null;
}

export function flipBaseBoxHeightIn(isAda: boolean): number {
  return isAda ? FLIP_ADA_BASE_HEIGHT_IN : FLIP_STANDARD_BASE_HEIGHT_IN;
}

export function encodeFlipIntakeNote(intake: FlipIntakePreferences): string {
  return `${FLIP_INTAKE_NOTE_PREFIX}${JSON.stringify({
    isAda: intake.isAda,
    goal: intake.goal,
    roomType: intake.roomType,
    refaceMaterialId: intake.refaceMaterialId ?? FLIP_DEFAULT_REFACE_MATERIAL_ID,
  })}`;
}

export function decodeFlipIntakeNote(note: string | null | undefined): FlipIntakePreferences | null {
  if (!note || !note.startsWith(FLIP_INTAKE_NOTE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(note.slice(FLIP_INTAKE_NOTE_PREFIX.length)) as Partial<FlipIntakePreferences>;
    return normalizeFlipIntake(parsed);
  } catch {
    return null;
  }
}

export function stripFlipIntakeNotes(notes: readonly string[] | null | undefined): string[] {
  return (notes ?? []).filter((note) => !note.startsWith(FLIP_INTAKE_NOTE_PREFIX));
}

export function readFlipIntakeFromNotes(notes: readonly string[] | null | undefined): FlipIntakePreferences | null {
  for (const note of notes ?? []) {
    const decoded = decodeFlipIntakeNote(note);
    if (decoded) return decoded;
  }
  return null;
}

export function withFlipIntakeNote(
  notes: readonly string[] | null | undefined,
  intake: FlipIntakePreferences,
): string[] {
  return [...stripFlipIntakeNotes(notes), encodeFlipIntakeNote(intake)];
}

export function designerModeFromGoal(goal: FlipGoal, requested?: FlipDesignerMode | null): FlipDesignerMode {
  if (requested === "reface" || requested === "new_construction") return requested;
  return goal === "reface" ? "reface" : "new_construction";
}

export function flipIntakeView(intake: FlipIntakePreferences) {
  return {
    isAda: intake.isAda,
    goal: intake.goal,
    roomType: intake.roomType,
    refaceMaterialId: intake.refaceMaterialId ?? FLIP_DEFAULT_REFACE_MATERIAL_ID,
    adaNotice: flipAdaNotice(intake.isAda),
    adaBaseHeightIn: intake.isAda ? FLIP_ADA_BASE_HEIGHT_IN : null,
    adaCountertopThicknessIn: intake.isAda ? FLIP_ADA_COUNTERTOP_THICKNESS_IN : null,
    adaFinishedCounterHeightIn: intake.isAda ? FLIP_ADA_FINISHED_COUNTER_HEIGHT_IN : null,
  };
}
