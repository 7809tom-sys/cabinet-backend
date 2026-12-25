/**
 * Flip My Kitchen — Phase 1 API.
 *
 * This is the private-test foundation and the photo/check-screen flow:
 *  - two owner-controlled Off/Test/On switches;
 *  - owner-added testers, checked by login;
 *  - private wall photos with EXIF stripped and a signed-URL read path;
 *  - per-wall tape measurements and confirmations;
 *  - opening a confirmed rectangle in the existing Designer.
 *
 * Automatic detection, cabinet generation, reface pricing and checkout are
 * later phases. They must read these same switch and confirmation records.
 */
import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, or } from "drizzle-orm";
import { z } from "zod";
import {
  flipFeatureSettings,
  flipPhotos,
  flipProjects,
  flipTesters,
  flipWalls,
  kitchenDesigns,
  users,
} from "../../drizzle/schema";
import {
  FLIP_DEFAULT_WALLS,
  FLIP_FEATURE_STATES,
  FLIP_WALL_KINDS,
  clampFlipRefaceForFeature,
  flipRoomDimensionWalls,
  resolveFlipAccess,
  type FlipFeatureState,
  type FlipWallKind,
} from "@shared/flipMyKitchen";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { getDb, isOwnerIdentity } from "../db";
import { processFlipPhotoBuffer } from "../lib/flipPhoto";
import {
  PRIVATE_BUCKET,
  storageDeleteFromBucket,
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

const featureStateInput = z.enum(FLIP_FEATURE_STATES);
const wallKindInput = z.enum(FLIP_WALL_KINDS);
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

function projectView(row: typeof flipProjects.$inferSelect) {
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
  };
}

function wallView(row: typeof flipWalls.$inferSelect) {
  return {
    id: row.id,
    projectId: row.projectId,
    sortOrder: row.sortOrder,
    label: row.label,
    kind: row.kind,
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

async function loadProjectView(db: Database, project: typeof flipProjects.$inferSelect) {
  const [walls, photos] = await Promise.all([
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
  ]);
  const views = photos.map(photoView);
  return {
    project: projectView(project),
    walls: walls.map((wall) => ({
      ...wallView(wall),
      photos: views.filter((photo) => photo.wallId === wall.id),
    })),
    otherPhotos: views.filter((photo) => photo.wallId == null),
  };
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
      return rows.map(projectView);
    }),

    create: protectedProcedure
      .input(z.object({ name: z.string().trim().min(1).max(160).optional() }).optional())
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        const { settings } = await assertCanUseFeature(db, ctx.user);
        const name = input?.name?.trim() || "My kitchen";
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
              kind: wall.kind,
            })),
          );
          return id;
        });
        return { id: projectId };
      }),

    get: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
        await assertCanUseFeature(db, ctx.user);
        const project = await ownedProject(db, ctx.user.id, input.id);
        return loadProjectView(db, project);
      }),

    save: protectedProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          name: z.string().trim().min(1).max(160).optional(),
          ceilingHeightIn: z.number().positive().max(240).nullable().optional(),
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
            await tx
              .update(flipWalls)
              .set({
                sortOrder: index,
                label: wall.label,
                kind: wall.kind,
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
        const kind: FlipWallKind = input.kind ?? "other";
        const label = input.label?.trim() || `Wall ${existing.length + 1}`;
        const result = await db.insert(flipWalls).values({
          projectId: project.id,
          sortOrder: Math.max(-1, ...existing.map((wall) => wall.sortOrder)) + 1,
          label,
          kind,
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
        if (project.designId != null) {
          const [existing] = await db
            .select({ id: kitchenDesigns.id, isTest: kitchenDesigns.isTest })
            .from(kitchenDesigns)
            .where(and(eq(kitchenDesigns.id, project.designId), eq(kitchenDesigns.userId, ctx.user.id)))
            .limit(1);
          if (existing) return { designId: existing.id, isTest: existing.isTest };
        }

        const [walls, photos] = await Promise.all([
          db
            .select()
            .from(flipWalls)
            .where(eq(flipWalls.projectId, project.id))
            .orderBy(asc(flipWalls.sortOrder), asc(flipWalls.id)),
          db
            .select({ wallId: flipPhotos.wallId })
            .from(flipPhotos)
            .where(eq(flipPhotos.projectId, project.id)),
        ]);
        if (walls.length < 2) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Add at least a back wall and a side wall before opening the designer.",
          });
        }
        const wallsWithPhotos = new Set(photos.map((photo) => photo.wallId).filter((id): id is number => id != null));
        const missingPhoto = walls.find((wall) => !wallsWithPhotos.has(wall.id));
        if (missingPhoto) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `Add a photo for ${missingPhoto.label} before opening the designer.`,
          });
        }
        const unmeasured = walls.find((wall) => {
          const length = numeric(wall.lengthIn);
          return length == null || length <= 0 || !wall.tapeConfirmed;
        });
        if (unmeasured) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `Measure ${unmeasured.label} with a tape measure and check the confirmation before opening the designer.`,
          });
        }
        const { widthWall, depthWall } = flipRoomDimensionWalls(walls);
        const width = widthWall ? numeric(widthWall.lengthIn) : null;
        const depth = depthWall ? numeric(depthWall.lengthIn) : null;
        if (!widthWall || !depthWall || !width || !depth) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Keep a back wall and a side wall with tape measurements so the room has a width and depth.",
          });
        }
        const ceiling = numeric(project.ceilingHeightIn);
        const roomData = {
          width,
          depth,
          ...(ceiling != null && ceiling > 0 ? { ceilingHeight: ceiling } : {}),
        };

        const design = await db.transaction(async (tx) => {
          const result = await tx.insert(kitchenDesigns).values({
            userId: ctx.user.id,
            affiliateId: project.affiliateId,
            name: project.isTest
              ? `[TEST] ${project.name}`.slice(0, 255)
              : project.name,
            roomData,
            placedCabinets: [],
            roomType: "kitchen",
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
  }),
});
