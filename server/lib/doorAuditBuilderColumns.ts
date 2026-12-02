/**
 * Score-gated audit builder (Tom, Dec 2 2026, 4:08 AM CT).
 *
 * A door renders in the 3D Designer through the Door Rendering Audit builder only
 * when its approved render scored 10 AND it is approved. The Designer reads that
 * from two door_styles columns this file owns:
 *   - approvedOverallScore: the approved version's overallScore
 *   - approvedRenderConstruction: what the audit drew for that version (the
 *     frontend's AuditRenderSnapshot: color, profile, construction, parsed
 *     description), saved on the version at submit and copied here on Approve.
 * and one door_rendering_versions column, renderConstruction.
 *
 * docs/sql/0307_door_audit_builder_snapshot.tidb.sql adds them BY HAND. Like the
 * 0280 color source columns they are NOT on the main drizzle table objects, so a
 * plain select().from(doorStyles) / doorRenderingVersions never depends on 0307.
 * Every read and write here probes information_schema first; with the columns
 * missing, reads return nulls (every door stays on the existing Designer code)
 * and writes are skipped. Nothing here ever throws into the caller.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { int, json, mysqlTable } from "drizzle-orm/mysql-core";
import { z } from "zod";

/** Same physical table as `doorStyles`; only the id and the two 0307 columns. */
export const doorStyleAuditBuilder = mysqlTable("door_styles", {
  id: int("id").primaryKey(),
  approvedOverallScore: int("approvedOverallScore"),
  approvedRenderConstruction: json("approvedRenderConstruction").$type<Record<string, unknown> | null>(),
});

/** Same physical table as `doorRenderingVersions`; only the id and the 0307 column. */
export const doorRenderingVersionConstruction = mysqlTable("door_rendering_versions", {
  id: int("id").primaryKey(),
  renderConstruction: json("renderConstruction").$type<Record<string, unknown> | null>(),
});

export const DOOR_AUDIT_BUILDER_MIGRATION = "docs/sql/0307_door_audit_builder_snapshot.tidb.sql";
export const DOOR_AUDIT_BUILDER_RECHECK_MS = 60_000;

/**
 * The snapshot the admin browser sends. Kept loose on purpose (the frontend owns
 * its shape and version), but bounded: an object with a numeric `version`, under 16 KB.
 */
export const renderConstructionInput = z
  .record(z.string(), z.unknown())
  .refine((value) => typeof value.version === "number", { message: "renderConstruction needs a version." })
  .refine((value) => JSON.stringify(value).length <= 16_384, { message: "renderConstruction is too large." })
  .optional();

type ExecDb = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };
type AnyDb = ExecDb & { select: (...args: any[]) => any; update: (...args: any[]) => any };

let cache: { available: boolean; checkedAt: number } | null = null;

export function resetDoorAuditBuilderColumnsCache(): void {
  cache = null;
}

function firstRow(result: unknown): Record<string, unknown> | null {
  const rows = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  const first = Array.isArray(rows) ? rows[0] : null;
  return first && typeof first === "object" ? (first as Record<string, unknown>) : null;
}

/** True once all three 0307 columns exist. A true answer is cached; false is rechecked every minute. */
export async function doorAuditBuilderColumnsAvailable(db: ExecDb, now: number = Date.now()): Promise<boolean> {
  if (cache?.available) return true;
  if (cache && now - cache.checkedAt < DOOR_AUDIT_BUILDER_RECHECK_MS) return false;
  let available = false;
  try {
    const result = await db.execute(sql`
      SELECT COUNT(*) AS columnCount
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND (
          (table_name = 'door_styles' AND column_name IN ('approvedOverallScore', 'approvedRenderConstruction'))
          OR (table_name = 'door_rendering_versions' AND column_name = 'renderConstruction')
        )
    `);
    const row = firstRow(result);
    const count = Number(row?.columnCount ?? (row ? Object.values(row)[0] : 0));
    available = Number.isFinite(count) && count >= 3;
  } catch (error) {
    console.warn("[door audit builder] column probe failed; treating 0307 as not run", error);
  }
  cache = { available, checkedAt: now };
  return available;
}

export type DoorAuditBuilderColumns = {
  approvedOverallScore: number | null;
  approvedRenderConstruction: Record<string, unknown> | null;
};

export const EMPTY_DOOR_AUDIT_BUILDER_COLUMNS: DoorAuditBuilderColumns = Object.freeze({
  approvedOverallScore: null,
  approvedRenderConstruction: null,
}) as DoorAuditBuilderColumns;

function asObject(value: unknown): Record<string, unknown> | null {
  if (value == null) return null;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Add approvedOverallScore / approvedRenderConstruction to each style row. Never throws. */
export async function withDoorAuditBuilderColumns<T extends { id: number }>(
  db: AnyDb,
  rows: T[],
): Promise<Array<T & DoorAuditBuilderColumns>> {
  const empty = () => rows.map((row) => ({ ...row, ...EMPTY_DOOR_AUDIT_BUILDER_COLUMNS }));
  if (rows.length === 0) return [];
  if (!(await doorAuditBuilderColumnsAvailable(db))) return empty();
  try {
    const ids = Array.from(new Set(rows.map((row) => row.id)));
    const stored: Array<{ id: number; approvedOverallScore: number | null; approvedRenderConstruction: unknown }> = [];
    for (let start = 0; start < ids.length; start += 1000) {
      const part = await db
        .select({
          id: doorStyleAuditBuilder.id,
          approvedOverallScore: doorStyleAuditBuilder.approvedOverallScore,
          approvedRenderConstruction: doorStyleAuditBuilder.approvedRenderConstruction,
        })
        .from(doorStyleAuditBuilder)
        .where(inArray(doorStyleAuditBuilder.id, ids.slice(start, start + 1000)));
      stored.push(...part);
    }
    const byId = new Map(stored.map((row) => [row.id, row]));
    return rows.map((row) => {
      const hit = byId.get(row.id);
      const score = hit?.approvedOverallScore;
      return {
        ...row,
        approvedOverallScore: score == null || !Number.isFinite(Number(score)) ? null : Number(score),
        approvedRenderConstruction: asObject(hit?.approvedRenderConstruction),
      };
    });
  } catch (error) {
    resetDoorAuditBuilderColumnsCache();
    console.warn("[door audit builder] read failed; every door stays on the existing Designer code", error);
    return empty();
  }
}

/** Save what the audit drew on the version it produced. Skipped before 0307. */
export async function saveVersionRenderConstruction(
  db: AnyDb,
  versionId: number,
  renderConstruction: Record<string, unknown> | null | undefined,
): Promise<boolean> {
  if (!renderConstruction) return false;
  if (!(await doorAuditBuilderColumnsAvailable(db))) return false;
  try {
    await db.update(doorRenderingVersionConstruction)
      .set({ renderConstruction })
      .where(eq(doorRenderingVersionConstruction.id, versionId));
    return true;
  } catch (error) {
    resetDoorAuditBuilderColumnsCache();
    console.warn(`[door audit builder] could not save the render construction for version ${versionId}`, error);
    return false;
  }
}

/**
 * On Approve (accept / revert) copy the approved version's score and snapshot onto
 * the style; on revoke clear both. Called from recordDecision's one writeback.
 */
export async function writeApprovedAuditBuilder(
  db: AnyDb,
  styleId: number,
  accepted: { id: number; overallScore: number | null } | null,
): Promise<{ applied: boolean; values: DoorAuditBuilderColumns }> {
  let values: DoorAuditBuilderColumns = { ...EMPTY_DOOR_AUDIT_BUILDER_COLUMNS };
  if (!(await doorAuditBuilderColumnsAvailable(db))) return { applied: false, values };
  try {
    if (accepted) {
      const [version] = await db
        .select({ renderConstruction: doorRenderingVersionConstruction.renderConstruction })
        .from(doorRenderingVersionConstruction)
        .where(eq(doorRenderingVersionConstruction.id, accepted.id))
        .limit(1);
      values = {
        approvedOverallScore: accepted.overallScore ?? null,
        approvedRenderConstruction: asObject(version?.renderConstruction),
      };
    }
    await db.update(doorStyleAuditBuilder).set(values).where(eq(doorStyleAuditBuilder.id, styleId));
    return { applied: true, values };
  } catch (error) {
    resetDoorAuditBuilderColumnsCache();
    console.warn(`[door audit builder] approval copy failed for style ${styleId}; the door stays on the existing Designer code`, error);
    return { applied: false, values };
  }
}
