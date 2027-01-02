/**
 * Multi-Unit Builder API.
 *
 * The builder designs each floor plan in the normal Designer, attaches a unit
 * count, chooses the project finish/door style (with optional per-batch
 * overrides), and sees one rolled-up build list. No price is returned to the
 * builder. Commission rates live on partner settings and are admin-only.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, protectedProcedure as baseProtectedProcedure, publicProcedure, router } from "../_core/trpc";
import {
  countertopQuotes,
  crmDeals,
  doorStyles,
  kitchenDesigns,
  multiUnitBatchAllocations,
  multiUnitCustomRequests,
  multiUnitFactoryDoorStyleMap,
  multiUnitFactoryFinishMap,
  multiUnitFactorySkuMap,
  multiUnitFinishBatches,
  multiUnitFloorPlanRooms,
  multiUnitFloorPlans,
  multiUnitPartners,
  multiUnitProjects,
  multiUnitQuoteRequests,
  multiUnitRoomItems,
  multiUnitSamples,
  type MultiUnitPartner,
  type MultiUnitFloorPlanRoom,
  type MultiUnitProject,
} from "../../drizzle/schema";
import {
  MINWAX_STAIN_COLORS,
  SHERWIN_WILLIAMS_PAINT_COLORS,
  normalizeMultiUnitFinishCode,
  type MultiUnitColorOption,
} from "../../shared/multiUnitFinishCatalog";
import {
  MULTI_UNIT_ASSEMBLY_TYPES,
  MULTI_UNIT_FINISH_TYPES,
  MULTI_UNIT_PARTNER_TYPES,
  MULTI_UNIT_PROJECT_TYPES,
  bathroomFixtureKindLabel,
  canApproveSample,
  canUseMultiUnitBuilder,
  canEditBatches,
  canEditFloorPlans,
  canEditProjectFinishes,
  canRejectSample,
  canReleaseToProduction,
  canRequestQuoteSample,
  canSubmitQuoteRequests,
  defaultMultiUnitRoomsFor,
  finishStandardFor,
  finishStandardLabel,
  multiUnitFinishMappingKey,
  nextProjectStatusAfterSampleApproval,
  nextProjectStatusAfterSampleRejection,
  normalizeMultiUnitCode,
  type MultiUnitBathroomFixtureLine,
} from "../../shared/multiUnitBuilder";
import {
  addCrmActivity,
  allocationError,
  countMissingFactoryMappings,
  ensureProjectCrmDeal,
  extractPlanBathroomFixtures,
  extractPlanCabinetItems,
  factoryBuildListCsv,
  isAdminUser,
  linkDesignToProjectDeal,
  loadCabinetLookup,
  loadFactoryMappingBundle,
  loadProjectGraph,
  loadVisibleProject,
  masterBuildListCsv,
  parseJsonObject,
  productRef,
  projectProducts,
  readTakeoff,
  requireDb,
  sendPartnerEmail,
} from "../lib/multiUnitData";
import { sendEmail } from "../email";

const productInput = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(256),
  code: z.string().trim().max(64).nullable().optional(),
  category: z.string().trim().max(128).nullable().optional(),
  subCategory: z.string().trim().max(128).nullable().optional(),
  size: z.string().trim().max(128).nullable().optional(),
});

function insertedId(result: unknown): number {
  return (result as unknown as [{ insertId: number }])[0].insertId;
}

function cleanText(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

function finishCatalogFor(finishType: "paint" | "stain"): readonly MultiUnitColorOption[] {
  return finishType === "stain" ? MINWAX_STAIN_COLORS : SHERWIN_WILLIAMS_PAINT_COLORS;
}

function findFinishColor(finishType: "paint" | "stain", code: string | null | undefined): MultiUnitColorOption | null {
  const wanted = normalizeMultiUnitFinishCode(code);
  if (!wanted) return null;
  return finishCatalogFor(finishType).find((option) => normalizeMultiUnitFinishCode(option.code) === wanted) ?? null;
}

const nullableTrimmed = (max: number) => z.string().trim().max(max).nullable().optional();

const finishSettingsInput = z.object({
  projectId: z.number().int().positive(),
  finishType: z.enum(MULTI_UNIT_FINISH_TYPES),
  finishColorCode: z.string().trim().max(32).nullable().optional(),
  woodSpecies: nullableTrimmed(128),
  doorStyleId: z.number().int().positive().nullable().optional(),
  cabinetAssembly: z.enum(MULTI_UNIT_ASSEMBLY_TYPES),
  countertopProduct: productInput.nullable().optional(),
  backsplashProduct: productInput.nullable().optional(),
  sinkProduct: productInput.nullable().optional(),
  faucetProduct: productInput.nullable().optional(),
  flooringProduct: productInput.nullable().optional(),
  hardwarePull: productInput.nullable().optional(),
  hardwareKnob: productInput.nullable().optional(),
});

const batchUpsertInput = z.object({
  projectId: z.number().int().positive(),
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(160),
  finishColorCode: z.string().trim().max(32).nullable().optional(),
  doorStyleId: z.number().int().positive().nullable().optional(),
  countertopProduct: productInput.nullable().optional(),
  notes: nullableTrimmed(2000),
  allocations: z.array(z.object({
    floorPlanId: z.number().int().positive(),
    units: z.number().int().min(0).max(1_000_000),
  })).max(100),
});

const takeoffInput = z.object({
  countertopSqFt: z.number().min(0).optional().nullable(),
  countertopSlabs: z.number().min(0).optional().nullable(),
  countertopLinearFeet: z.number().min(0).optional().nullable(),
  backsplashSqFt: z.number().min(0).optional().nullable(),
  sinkCount: z.number().min(0).optional().nullable(),
  faucetCount: z.number().min(0).optional().nullable(),
  flooringSqFt: z.number().min(0).optional().nullable(),
  hardwareKnobs: z.number().min(0).optional().nullable(),
  hardwarePulls: z.number().min(0).optional().nullable(),
  hardwareCupPulls: z.number().min(0).optional().nullable(),
}).optional().nullable();

async function findProjectPlan(db: Awaited<ReturnType<typeof requireDb>>, projectId: number, planId: number) {
  const [plan] = await db.select().from(multiUnitFloorPlans)
    .where(and(eq(multiUnitFloorPlans.id, planId), eq(multiUnitFloorPlans.projectId, projectId)))
    .limit(1);
  if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Floor plan not found on this project." });
  return plan;
}

async function validateDoorStyle(db: Awaited<ReturnType<typeof requireDb>>, doorStyleId: number | null | undefined) {
  if (doorStyleId == null) return;
  const [style] = await db.select({ id: doorStyles.id }).from(doorStyles).where(eq(doorStyles.id, doorStyleId)).limit(1);
  if (!style) throw new TRPCError({ code: "BAD_REQUEST", message: "That door style is not in the Old Guys Cabinetry catalog." });
}

async function touchProject(db: Awaited<ReturnType<typeof requireDb>>, projectId: number) {
  try {
    await db.update(multiUnitProjects).set({ updatedAt: new Date() }).where(eq(multiUnitProjects.id, projectId));
  } catch {
    // A summary timestamp must never fail the real save.
  }
}

async function findProjectRoom(
  db: Awaited<ReturnType<typeof requireDb>>,
  projectId: number,
  roomId: number,
): Promise<{ room: MultiUnitFloorPlanRoom; plan: typeof multiUnitFloorPlans.$inferSelect }> {
  const [room] = await db.select().from(multiUnitFloorPlanRooms).where(eq(multiUnitFloorPlanRooms.id, roomId)).limit(1);
  if (!room) throw new TRPCError({ code: "NOT_FOUND", message: "Room design not found." });
  const [plan] = await db.select().from(multiUnitFloorPlans)
    .where(and(eq(multiUnitFloorPlans.id, room.floorPlanId), eq(multiUnitFloorPlans.projectId, projectId)))
    .limit(1);
  if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Room design does not belong to this project." });
  return { room, plan };
}

/**
 * Rollout gate: admin-only until MULTI_UNIT_BUILDER_ADMIN_ONLY is flipped.
 * Keeping this at the procedure level means a non-admin cannot bypass the
 * hidden nav/page button by calling the API directly.
 */
const multiUnitProtectedProcedure = baseProtectedProcedure.use(({ ctx, next }) => {
  if (!canUseMultiUnitBuilder(ctx.user.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Multi-Unit Builder is admin-only during the current rollout.",
    });
  }
  return next();
});

export const multiUnitBuilderRouter = router({
  /** The complete published paint and stain standards the builder picks from. */
  finishOptions: publicProcedure.query(() => ({
    paint: { standard: "sherwin-williams", label: "Sherwin-Williams", colors: SHERWIN_WILLIAMS_PAINT_COLORS },
    stain: { standard: "minwax", label: "Minwax", colors: MINWAX_STAIN_COLORS },
  })),

  listProjects: multiUnitProtectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const admin = isAdminUser(ctx.user);
    const projects = await db.select().from(multiUnitProjects)
      .where(admin ? undefined : eq(multiUnitProjects.userId, ctx.user.id))
      .orderBy(desc(multiUnitProjects.updatedAt))
      .limit(200);
    if (projects.length === 0) return [];
    const projectIds = projects.map((project) => project.id);
    const planRows = await db.select({
      id: multiUnitFloorPlans.id,
      projectId: multiUnitFloorPlans.projectId,
      unitCount: multiUnitFloorPlans.unitCount,
    }).from(multiUnitFloorPlans).where(inArray(multiUnitFloorPlans.projectId, projectIds));
    const planIds = planRows.map((plan) => plan.id);
    const roomRows = planIds.length > 0
      ? await db.select({
        floorPlanId: multiUnitFloorPlanRooms.floorPlanId,
        designSavedAt: multiUnitFloorPlanRooms.designSavedAt,
      }).from(multiUnitFloorPlanRooms).where(inArray(multiUnitFloorPlanRooms.floorPlanId, planIds))
      : [];
    const designedPlanIds = new Set(roomRows.filter((room) => room.designSavedAt != null).map((room) => room.floorPlanId));
    const byProject = new Map<number, { planCount: number; designedPlanCount: number; designedUnits: number }>();
    for (const plan of planRows) {
      const stat = byProject.get(plan.projectId) ?? { planCount: 0, designedPlanCount: 0, designedUnits: 0 };
      stat.planCount += 1;
      stat.designedUnits += plan.unitCount;
      if (designedPlanIds.has(plan.id)) stat.designedPlanCount += 1;
      byProject.set(plan.projectId, stat);
    }
    return projects.map((project) => {
      const stat = byProject.get(project.id);
      return {
        id: project.id,
        name: project.name,
        location: project.location,
        projectType: project.projectType,
        totalUnitCount: project.totalUnitCount,
        status: project.status,
        planCount: Number(stat?.planCount ?? 0),
        designedPlanCount: Number(stat?.designedPlanCount ?? 0),
        designedUnits: Number(stat?.designedUnits ?? 0),
        updatedAt: project.updatedAt,
        createdAt: project.createdAt,
      };
    });
  }),

  createProject: multiUnitProtectedProcedure
    .input(z.object({
      name: z.string().trim().min(2).max(200),
      location: nullableTrimmed(256),
      totalUnitCount: z.number().int().min(1).max(1_000_000),
      projectType: z.enum(MULTI_UNIT_PROJECT_TYPES).default("apartment"),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const result = await db.insert(multiUnitProjects).values({
        userId: ctx.user.id,
        name: input.name,
        location: cleanText(input.location),
        totalUnitCount: input.totalUnitCount,
        projectType: input.projectType,
      });
      const id = insertedId(result);
      const [project] = await db.select().from(multiUnitProjects).where(eq(multiUnitProjects.id, id)).limit(1);
      if (!project) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Project was created but could not be read back." });
      const crmDealId = await ensureProjectCrmDeal(db, {
        project,
        user: ctx.user as unknown as { id: number; name?: string | null; email?: string | null; companyName?: string | null },
      });
      return { id, crmDealId };
    }),

  getProject: multiUnitProtectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.id, ctx.user);
      const admin = isAdminUser(ctx.user);
      const graph = await loadProjectGraph(db, project);
      const [allPartners, samples, quoteRequests, customRequests] = await Promise.all([
        db.select().from(multiUnitPartners),
        db.select().from(multiUnitSamples).where(eq(multiUnitSamples.projectId, project.id)).orderBy(desc(multiUnitSamples.createdAt)),
        db.select().from(multiUnitQuoteRequests).where(eq(multiUnitQuoteRequests.projectId, project.id)).orderBy(desc(multiUnitQuoteRequests.createdAt)),
        db.select().from(multiUnitCustomRequests).where(eq(multiUnitCustomRequests.projectId, project.id)).orderBy(desc(multiUnitCustomRequests.createdAt)),
      ]);
      const partnerById = new Map<number, MultiUnitPartner>(allPartners.map((partner) => [partner.id, partner]));
      const live = allPartners.filter((partner) => partner.isActive && partner.isLiveForQuotes);
      const liveFactories = live.filter((partner) => partner.partnerType === "factory");
      const liveCountertop = live.find((partner) => partner.partnerType === "countertop_fabricator") ?? null;
      const liveHardware = live.find((partner) => partner.partnerType === "hardware_supplier") ?? null;
      const livePelican = live.find((partner) => partner.partnerType === "pelican") ?? null;
      const products = projectProducts(project);
      const owner = project.userId === ctx.user.id;
      const manager = owner || admin;
      const styleName = project.doorStyleId != null ? graph.doorStyleNames.get(project.doorStyleId) ?? null : null;
      const finishName = project.finishColorName ?? (project.finishColorCode
        ? findFinishColor(project.finishType, project.finishColorCode)?.name ?? null
        : null);
      const finishHex = project.finishColorHex ?? (project.finishColorCode
        ? findFinishColor(project.finishType, project.finishColorCode)?.hex ?? null
        : null);

      const planRows = graph.plans.map((plan) => {
        const rooms = graph.roomsByPlan.get(plan.id) ?? [];
        const roomRows = rooms.map((room) => {
          const roomItems = graph.itemsByRoom.get(room.id) ?? [];
          const roomFixtures = graph.bathroomFixturesByRoom.get(room.id) ?? [];
          return {
            id: room.id,
            name: room.name,
            roomType: room.roomType,
            kitchenDesignId: room.kitchenDesignId,
            hasDesign: Boolean(room.designSavedAt),
            designSavedAt: room.designSavedAt,
            itemCount: roomItems.reduce((sum, item) => sum + item.quantity, 0),
            cabinetCodeCount: roomItems.length,
            bathroomFixtureCount: roomFixtures.reduce((sum, fixture) => sum + fixture.quantity, 0),
            sortOrder: room.sortOrder,
          };
        });
        const roomItemCount = roomRows.reduce((sum, room) => sum + room.itemCount, 0);
        const latestDesignAt = rooms.reduce<Date | null>((latest, room) => {
          if (!room.designSavedAt) return latest;
          return !latest || new Date(room.designSavedAt).getTime() > latest.getTime() ? room.designSavedAt : latest;
        }, null);
        return {
          id: plan.id,
          name: plan.name,
          roomType: plan.roomType,
          unitCount: plan.unitCount,
          hasDesign: rooms.some((room) => room.designSavedAt != null),
          designSavedAt: latestDesignAt,
          itemCount: roomItemCount,
          cabinetCodeCount: roomRows.reduce((sum, room) => sum + room.cabinetCodeCount, 0),
          bathroomFixtureCount: roomRows.reduce((sum, room) => sum + room.bathroomFixtureCount, 0),
          designRoomCount: roomRows.filter((room) => room.hasDesign).length,
          roomCount: roomRows.length,
          rooms: roomRows,
          sortOrder: plan.sortOrder,
        };
      });
      const batchRows = graph.batches.map((batch) => {
        const rolled = graph.rollup.batches.find((entry) => !entry.isDefault && entry.id === batch.id);
        return {
          id: batch.id,
          name: batch.name,
          finishColorCode: batch.finishColorCode,
          finishName: batch.finishName,
          finishHex: batch.finishHex,
          doorStyleId: batch.doorStyleId,
          doorStyleName: batch.doorStyleId != null ? graph.doorStyleNames.get(batch.doorStyleId) ?? null : null,
          countertopProduct: productRef(batch.countertopProductId, batch.countertopProductName, batch.countertopProductCode),
          notes: batch.notes,
          sortOrder: batch.sortOrder,
          allocations: graph.allocationsByBatch.get(batch.id) ?? [],
          totalUnits: rolled?.totalUnits ?? 0,
          bathroomFixtureCount: rolled?.bathroomFixtureCount ?? 0,
        };
      });

      const sampleRows = samples.map((sample) => ({
        id: sample.id,
        round: sample.round,
        status: sample.status,
        partnerId: sample.partnerId,
        partnerName: sample.partnerId != null ? partnerById.get(sample.partnerId)?.name ?? null : null,
        doorStyleId: sample.doorStyleId,
        doorStyleName: sample.doorStyleId != null ? graph.doorStyleNames.get(sample.doorStyleId) ?? null : null,
        finishType: sample.finishType,
        finishColorCode: sample.finishColorCode,
        finishColorName: sample.finishColorName,
        factoryFinishName: sample.factoryFinishName,
        trackingNumber: sample.trackingNumber,
        carrier: sample.carrier,
        requestedAt: sample.requestedAt,
        shippedAt: sample.shippedAt,
        approvedAt: sample.approvedAt,
        rejectedAt: sample.rejectedAt,
        rejectionReason: sample.rejectionReason,
        dueAt: sample.dueAt,
      }));
      const currentSample = sampleRows[0] ?? null;

      const quoteRows = quoteRequests.map((request) => ({
        id: request.id,
        kind: request.kind,
        partnerId: request.partnerId,
        partnerName: partnerById.get(request.partnerId)?.name ?? "Partner",
        status: request.status,
        sentAt: request.sentAt,
        emailStatus: request.emailStatus,
        createdAt: request.createdAt,
      }));

      const readinessBlockers: string[] = [];
      const readinessWarnings: string[] = [];
      if (graph.rollup.targetUnits <= 0) readinessBlockers.push("Set the project's total unit count.");
      if (graph.rollup.designedUnits !== graph.rollup.targetUnits && graph.rollup.targetUnits > 0) {
        const difference = graph.rollup.targetUnits - graph.rollup.designedUnits;
        readinessBlockers.push(difference > 0
          ? `${difference} project units are not yet assigned to a floor plan.`
          : `Floor plans are assigned ${-difference} more units than the project total.`);
      }
      for (const plan of graph.plans) {
        if (plan.unitCount <= 0) continue;
        const rooms = graph.roomsByPlan.get(plan.id) ?? [];
        if (rooms.length === 0) {
          readinessBlockers.push(`Add at least one room to "${plan.name}" before submitting.`);
          continue;
        }
        for (const room of rooms) {
          if (!room.designSavedAt) {
            readinessBlockers.push(`Design "${room.name}" in "${plan.name}", or remove the room before submitting.`);
          }
        }
      }
      for (const issue of graph.rollup.issues) {
        if (/not yet assigned|more than the project's|below the/i.test(issue)) continue;
        readinessBlockers.push(issue);
      }
      if (!findFinishColor(project.finishType, project.finishColorCode)) readinessBlockers.push("Choose the project finish color.");
      if (project.doorStyleId == null) readinessBlockers.push("Choose the project door style.");
      if (graph.rollup.totalCabinets <= 0) readinessBlockers.push("Add cabinets in at least one floor plan.");
      if (graph.rollup.totalCountertopSqFt > 0 && !products.countertop) readinessBlockers.push("Choose the quartz countertop color.");
      if (graph.rollup.sinkCount > 0 && !products.sink) readinessBlockers.push("Choose the kitchen sink.");
      if (graph.rollup.faucetCount > 0 && !products.faucet) readinessBlockers.push("Choose the kitchen faucet.");
      if (graph.rollup.hardwareKnobs > 0 && !products.hardwareKnob) readinessBlockers.push("Choose the cabinet knob.");
      if (graph.rollup.hardwarePulls + graph.rollup.hardwareCupPulls > 0 && !products.hardwarePull) readinessBlockers.push("Choose the cabinet pull.");

      const pelicanItemsSelected = Boolean(
        (products.backsplash && graph.rollup.backsplashSqFt > 0)
        || (products.sink && graph.rollup.sinkCount > 0)
        || (products.faucet && graph.rollup.faucetCount > 0)
        || (products.flooring && graph.rollup.flooringSqFt > 0)
        || graph.rollup.bathroomFixtureCount > 0,
      );
      if (graph.rollup.hardwareKnobs + graph.rollup.hardwarePulls + graph.rollup.hardwareCupPulls > 0 && !liveHardware) {
        readinessBlockers.push("No live hardware supplier is configured for quote requests.");
      }
      if (pelicanItemsSelected && !livePelican) {
        readinessBlockers.push("No live Pelican partner is configured for quote requests.");
      }
      if (graph.rollup.totalCountertopSqFt > 0 && !liveCountertop) {
        readinessBlockers.push("No live countertop fabricator is configured for the slab quote.");
      }
      if (liveFactories.length === 0) readinessBlockers.push("No partner factory is live for quote requests.");
      if (!products.flooring && graph.rollup.flooringSqFt > 0) {
        readinessWarnings.push("Flooring is not selected. The flooring quantity is shown, but no flooring quote will be sent until you pick one.");
      }
      if (!products.backsplash && graph.rollup.backsplashSqFt > 0) {
        readinessWarnings.push("Backsplash is optional and not selected. No backsplash quote will be sent.");
      }
      if (project.cabinetAssembly === "assembled") {
        const anyCapacity = liveFactories.some((partner) => {
          const capacity = partner.assembledCabinetsPerContainer ?? 0;
          return capacity > 0 && graph.rollup.totalCabinets >= capacity * Math.max(1, partner.minimumContainerLoads);
        });
        if (!anyCapacity) {
          readinessBlockers.push("No live factory has an assembled-cabinet container count that covers this order.");
        }
      } else if (!graph.rollup.container.meetsMinimum) {
        readinessBlockers.push(graph.rollup.issues.find((issue) => /container minimum/i.test(issue))
          ?? "The order does not yet fill a container-load minimum.");
      }

      return {
        isAdmin: admin,
        isOwner: owner,
        project: {
          id: project.id,
          name: project.name,
          location: project.location,
          projectType: project.projectType,
          totalUnitCount: project.totalUnitCount,
          finishType: project.finishType,
          finishColorCode: project.finishColorCode,
          finishColorName: finishName,
          finishColorHex: finishHex,
          woodSpecies: project.woodSpecies,
          doorStyleId: project.doorStyleId,
          doorStyleName: styleName,
          cabinetAssembly: project.cabinetAssembly,
          status: project.status,
          sampleStatus: project.sampleStatus,
          awardedFactoryPartnerId: project.awardedFactoryPartnerId,
          awardedFactoryName: project.awardedFactoryPartnerId != null
            ? partnerById.get(project.awardedFactoryPartnerId)?.name ?? null
            : null,
          priceAgreedAt: project.priceAgreedAt,
          crmDealId: project.crmDealId,
          notes: project.notes,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
        },
        finish: {
          finishType: project.finishType,
          finishStandard: finishStandardFor(project.finishType),
          finishStandardLabel: finishStandardLabel(project.finishType),
          finishCode: project.finishColorCode,
          finishName,
          finishHex,
          woodSpecies: project.woodSpecies,
          doorStyleId: project.doorStyleId,
          doorStyleName: styleName,
        },
        products,
        plans: planRows,
        batches: batchRows,
        rollup: graph.rollup,
        samples: sampleRows,
        currentSample,
        quoteRequests: quoteRows,
        customRequests,
        factoryPartners: liveFactories.map((partner) => ({
          id: partner.id,
          name: partner.name,
          country: partner.country,
        })),
        lanes: {
          countertop: liveCountertop ? { id: liveCountertop.id, name: liveCountertop.name } : null,
          hardware: liveHardware ? { id: liveHardware.id, name: liveHardware.name } : null,
          pelican: livePelican ? { id: livePelican.id, name: livePelican.name } : null,
        },
        readiness: {
          ready: readinessBlockers.length === 0,
          blockers: readinessBlockers,
          warnings: readinessWarnings,
        },
        permissions: {
          canEditFloorPlans: manager && canEditFloorPlans(project.status),
          canEditFinishes: manager && canEditProjectFinishes(project.status),
          canEditBatches: manager && canEditBatches(project.status),
          canSubmitQuoteRequests: owner && canSubmitQuoteRequests(project.status),
          canApproveSample: owner && canApproveSample(project.status, project.sampleStatus),
          canRejectSample: owner && canRejectSample(project.status, project.sampleStatus),
          canRequestSample: admin && canRequestQuoteSample(project.status),
          canMarkPriceAgreed: admin && project.status === "quote_requested",
          canMarkSampleShipped: admin && project.status === "sample_in_production",
          canReleaseToProduction: admin && canReleaseToProduction(project.status, project.sampleStatus),
          canExport: manager,
        },
      };
    }),

  updateProjectInfo: multiUnitProtectedProcedure
    .input(z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(2).max(200).optional(),
      location: nullableTrimmed(256),
      totalUnitCount: z.number().int().min(1).max(1_000_000).optional(),
      projectType: z.enum(MULTI_UNIT_PROJECT_TYPES).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.id, ctx.user);
      if (!canEditFloorPlans(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Project details can only be changed while designing." });
      }
      if (input.totalUnitCount != null) {
        const assigned = await db.select({ total: sql<number>`coalesce(sum(${multiUnitFloorPlans.unitCount}), 0)` })
          .from(multiUnitFloorPlans).where(eq(multiUnitFloorPlans.projectId, project.id));
        const assignedUnits = Number(assigned[0]?.total ?? 0);
        if (input.totalUnitCount < assignedUnits) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `The project cannot have fewer units than the ${assignedUnits} already assigned to floor plans.`,
          });
        }
      }
      const values: Record<string, unknown> = {};
      if (input.name != null) values.name = input.name;
      if (input.location !== undefined) values.location = cleanText(input.location);
      if (input.totalUnitCount != null) values.totalUnitCount = input.totalUnitCount;
      if (input.projectType != null) values.projectType = input.projectType;
      if (Object.keys(values).length > 0) {
        await db.update(multiUnitProjects).set(values as never).where(eq(multiUnitProjects.id, project.id));
      }
      return { ok: true };
    }),

  deleteProject: multiUnitProtectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.id, ctx.user);
      if (project.userId !== ctx.user.id && !isAdminUser(ctx.user)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the project owner can delete this project." });
      }
      const plans = await db.select({ id: multiUnitFloorPlans.id }).from(multiUnitFloorPlans).where(eq(multiUnitFloorPlans.projectId, project.id));
      const batches = await db.select({ id: multiUnitFinishBatches.id }).from(multiUnitFinishBatches).where(eq(multiUnitFinishBatches.projectId, project.id));
      if (batches.length > 0) {
        await db.delete(multiUnitBatchAllocations).where(inArray(multiUnitBatchAllocations.batchId, batches.map((batch) => batch.id)));
      }
      if (plans.length > 0) {
        const planIds = plans.map((plan) => plan.id);
        const rooms = await db.select({ id: multiUnitFloorPlanRooms.id }).from(multiUnitFloorPlanRooms)
          .where(inArray(multiUnitFloorPlanRooms.floorPlanId, planIds));
        if (rooms.length > 0) {
          await db.delete(multiUnitRoomItems).where(inArray(multiUnitRoomItems.roomId, rooms.map((room) => room.id)));
        }
        await db.delete(multiUnitFloorPlanRooms).where(inArray(multiUnitFloorPlanRooms.floorPlanId, planIds));
      }
      await db.delete(multiUnitFinishBatches).where(eq(multiUnitFinishBatches.projectId, project.id));
      await db.delete(multiUnitFloorPlans).where(eq(multiUnitFloorPlans.projectId, project.id));
      await db.delete(multiUnitSamples).where(eq(multiUnitSamples.projectId, project.id));
      await db.delete(multiUnitQuoteRequests).where(eq(multiUnitQuoteRequests.projectId, project.id));
      await db.delete(multiUnitCustomRequests).where(eq(multiUnitCustomRequests.projectId, project.id));
      await db.delete(multiUnitProjects).where(eq(multiUnitProjects.id, project.id));
      return { ok: true };
    }),

  getDesignerContext: multiUnitProtectedProcedure
    .input(z.object({ projectId: z.number().int().positive(), roomId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      const { plan, room } = await findProjectRoom(db, project.id, input.roomId);
      const manager = project.userId === ctx.user.id || isAdminUser(ctx.user);
      return {
        projectId: project.id,
        projectName: project.name,
        planId: plan.id,
        planName: plan.name,
        roomId: room.id,
        roomName: room.name,
        roomType: room.roomType,
        unitCount: plan.unitCount,
        kitchenDesignId: room.kitchenDesignId,
        hasDesign: Boolean(room.designSavedAt),
        canSave: manager && canEditFloorPlans(project.status),
        projectStatus: project.status,
      };
    }),

  addFloorPlan: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      name: z.string().trim().min(1).max(200),
      roomType: z.string().trim().min(1).max(48).default("Kitchen"),
      unitCount: z.number().int().min(0).max(1_000_000),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditFloorPlans(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Floor plans can only be added while designing." });
      }
      const existing = await db.select({ sortOrder: multiUnitFloorPlans.sortOrder })
        .from(multiUnitFloorPlans).where(eq(multiUnitFloorPlans.projectId, project.id));
      const nextSort = existing.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1;
      const result = await db.insert(multiUnitFloorPlans).values({
        projectId: project.id,
        name: input.name,
        roomType: input.roomType,
        unitCount: input.unitCount,
        sortOrder: nextSort,
      });
      const planId = insertedId(result);
      const rooms = defaultMultiUnitRoomsFor(project.projectType);
      await db.insert(multiUnitFloorPlanRooms).values(rooms.map((room, index) => ({
        floorPlanId: planId,
        name: room.name,
        roomType: room.roomType,
        sortOrder: index,
      })));
      await touchProject(db, project.id);
      return { id: planId, rooms };
    }),

  updateFloorPlan: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      planId: z.number().int().positive(),
      name: z.string().trim().min(1).max(200).optional(),
      roomType: z.string().trim().min(1).max(48).optional(),
      unitCount: z.number().int().min(0).max(1_000_000).optional(),
      sortOrder: z.number().int().min(0).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditFloorPlans(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Floor plans can only be changed while designing." });
      }
      const plan = await findProjectPlan(db, project.id, input.planId);
      if (input.unitCount != null) {
        const allocated = await db.select({ units: multiUnitBatchAllocations.units })
          .from(multiUnitBatchAllocations).where(eq(multiUnitBatchAllocations.floorPlanId, plan.id));
        const assigned = allocated.reduce((sum, row) => sum + row.units, 0);
        if (input.unitCount < assigned) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `A finish batch assigns ${assigned} units to "${plan.name}". Raise the floor-plan count or lower that batch first.`,
          });
        }
      }
      const values: Record<string, unknown> = {};
      if (input.name != null) values.name = input.name;
      if (input.roomType != null) values.roomType = input.roomType;
      if (input.unitCount != null) values.unitCount = input.unitCount;
      if (input.sortOrder != null) values.sortOrder = input.sortOrder;
      if (Object.keys(values).length > 0) {
        await db.update(multiUnitFloorPlans).set(values as never).where(eq(multiUnitFloorPlans.id, plan.id));
      }
      await touchProject(db, project.id);
      return { ok: true };
    }),

  deleteFloorPlan: multiUnitProtectedProcedure
    .input(z.object({ projectId: z.number().int().positive(), planId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditFloorPlans(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Floor plans can only be removed while designing." });
      }
      const plan = await findProjectPlan(db, project.id, input.planId);
      await db.delete(multiUnitBatchAllocations).where(eq(multiUnitBatchAllocations.floorPlanId, plan.id));
      const planRooms = await db.select({ id: multiUnitFloorPlanRooms.id, name: multiUnitFloorPlanRooms.name })
        .from(multiUnitFloorPlanRooms).where(eq(multiUnitFloorPlanRooms.floorPlanId, plan.id));
      if (planRooms.length > 0) {
        await db.delete(multiUnitRoomItems).where(inArray(multiUnitRoomItems.roomId, planRooms.map((room) => room.id)));
        await db.delete(multiUnitFloorPlanRooms).where(eq(multiUnitFloorPlanRooms.floorPlanId, plan.id));
      }
      await db.delete(multiUnitFloorPlans).where(eq(multiUnitFloorPlans.id, plan.id));
      await touchProject(db, project.id);
      return { ok: true };
    }),

  addFloorPlanRoom: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      planId: z.number().int().positive(),
      name: z.string().trim().min(1).max(160),
      roomType: z.string().trim().min(1).max(48),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditFloorPlans(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Rooms can only be added while designing." });
      }
      const plan = await findProjectPlan(db, project.id, input.planId);
      const existing = await db.select({ sortOrder: multiUnitFloorPlanRooms.sortOrder })
        .from(multiUnitFloorPlanRooms).where(eq(multiUnitFloorPlanRooms.floorPlanId, plan.id));
      const nextSort = existing.reduce((max, room) => Math.max(max, room.sortOrder), -1) + 1;
      const result = await db.insert(multiUnitFloorPlanRooms).values({
        floorPlanId: plan.id,
        name: input.name,
        roomType: input.roomType,
        sortOrder: nextSort,
      });
      await touchProject(db, project.id);
      return { id: insertedId(result) };
    }),

  updateFloorPlanRoom: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      roomId: z.number().int().positive(),
      name: z.string().trim().min(1).max(160).optional(),
      roomType: z.string().trim().min(1).max(48).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditFloorPlans(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Rooms can only be changed while designing." });
      }
      const { room } = await findProjectRoom(db, project.id, input.roomId);
      const values: Record<string, unknown> = {};
      if (input.name != null) values.name = input.name;
      if (input.roomType != null) values.roomType = input.roomType;
      if (Object.keys(values).length > 0) {
        await db.update(multiUnitFloorPlanRooms).set(values as never).where(eq(multiUnitFloorPlanRooms.id, room.id));
      }
      await touchProject(db, project.id);
      return { ok: true };
    }),

  deleteFloorPlanRoom: multiUnitProtectedProcedure
    .input(z.object({ projectId: z.number().int().positive(), roomId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditFloorPlans(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Rooms can only be removed while designing." });
      }
      const { room, plan } = await findProjectRoom(db, project.id, input.roomId);
      const siblings = await db.select({ id: multiUnitFloorPlanRooms.id }).from(multiUnitFloorPlanRooms)
        .where(eq(multiUnitFloorPlanRooms.floorPlanId, plan.id));
      if (siblings.length <= 1) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `"${plan.name}" needs at least one room design. Remove the whole floor plan instead if you do not need it.`,
        });
      }
      await db.delete(multiUnitRoomItems).where(eq(multiUnitRoomItems.roomId, room.id));
      await db.delete(multiUnitFloorPlanRooms).where(eq(multiUnitFloorPlanRooms.id, room.id));
      await touchProject(db, project.id);
      return { ok: true };
    }),

  saveFloorPlanDesign: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      roomId: z.number().int().positive(),
      snapshot: z.any(),
      takeoff: takeoffInput,
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditFloorPlans(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "This project has moved past the design stage. Its floor plans are locked." });
      }
      const { plan, room } = await findProjectRoom(db, project.id, input.roomId);
      const snapshot = parseJsonObject(input.snapshot);
      const placedCabinets = Array.isArray(snapshot.placedCabinets) ? snapshot.placedCabinets : [];
      const selectedSurfaces = Array.isArray(snapshot.selectedSurfaces) ? snapshot.selectedSurfaces : [];
      const existingSnapshot = parseJsonObject(room.designSnapshot);
      const roomData = snapshot.roomData && typeof snapshot.roomData === "object"
        ? snapshot.roomData as object
        : Object.keys(existingSnapshot).length > 0
          ? (existingSnapshot.roomData as object | undefined) ?? null
          : null;
      if (!roomData && placedCabinets.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "The designer has no plan to save yet." });
      }
      const lookup = await loadCabinetLookup(db);
      const items = extractPlanCabinetItems({
        placedCabinets,
        selectedSurfaces,
        trimSettings: snapshot.trimSettings,
      }, lookup);
      const bathroomFixtures = extractPlanBathroomFixtures(snapshot);
      const takeoff = readTakeoff(input.takeoff ?? snapshot.takeoff ?? room.takeoff);
      const styleValue = snapshot.selectedStyleId ?? snapshot.styleId;
      const selectedStyleId = typeof styleValue === "number" && Number.isFinite(styleValue) && styleValue > 0 ? styleValue : null;
      const distributorValue = snapshot.selectedDistributorId ?? snapshot.distributorId;
      const selectedDistributorId = typeof distributorValue === "number" && Number.isFinite(distributorValue) && distributorValue > 0
        ? distributorValue
        : null;
      const designRoomType = typeof snapshot.roomType === "string" && snapshot.roomType.trim()
        ? snapshot.roomType.trim().slice(0, 32)
        : room.roomType;
      const designName = `${project.name} — ${plan.name} — ${room.name}`.slice(0, 256);
      const values = {
        name: designName,
        projectName: project.name,
        roomLabel: `${plan.name} · ${room.name}`.slice(0, 256),
        roomType: designRoomType,
        roomData,
        placedCabinets,
        selectedSurfaces,
        threeDPresentation: snapshot.threeDPresentation && typeof snapshot.threeDPresentation === "object"
          ? snapshot.threeDPresentation as object
          : null,
        selectedStyleId,
        selectedDistributorId,
        trimSettings: snapshot.trimSettings && typeof snapshot.trimSettings === "object"
          ? snapshot.trimSettings as object
          : null,
      };
      let kitchenDesignId = room.kitchenDesignId;
      if (kitchenDesignId != null) {
        const [existingDesign] = await db.select({ id: kitchenDesigns.id, userId: kitchenDesigns.userId })
          .from(kitchenDesigns).where(eq(kitchenDesigns.id, kitchenDesignId)).limit(1);
        if (!existingDesign || existingDesign.userId !== project.userId) {
          kitchenDesignId = null;
        }
      }
      if (kitchenDesignId != null) {
        await db.update(kitchenDesigns).set(values as never).where(eq(kitchenDesigns.id, kitchenDesignId));
      } else {
        const created = await db.insert(kitchenDesigns).values({
          ...values,
          userId: project.userId,
          affiliateId: null,
        } as never);
        kitchenDesignId = insertedId(created);
      }
      const sanitizedSnapshot = {
        roomData,
        placedCabinets,
        selectedSurfaces,
        threeDPresentation: values.threeDPresentation,
        selectedStyleId,
        selectedDistributorId,
        roomType: designRoomType,
        trimSettings: values.trimSettings,
        hardwareStyleId: typeof snapshot.hardwareStyleId === "string" ? snapshot.hardwareStyleId : null,
        catalogHardwareSelection: snapshot.catalogHardwareSelection ?? null,
        takeoff,
        nkbaReview: snapshot.nkbaReview ?? null,
      };
      await db.delete(multiUnitRoomItems).where(eq(multiUnitRoomItems.roomId, room.id));
      if (items.length > 0) {
        await db.insert(multiUnitRoomItems).values(items.map((item) => ({
          roomId: room.id,
          floorPlanId: plan.id,
          masterCode: item.masterCode,
          description: item.description,
          quantity: item.quantity,
        })));
      }
      await db.update(multiUnitFloorPlanRooms).set({
        kitchenDesignId,
        designSnapshot: sanitizedSnapshot as never,
        takeoff: takeoff as never,
        designSavedAt: new Date(),
      } as never).where(eq(multiUnitFloorPlanRooms.id, room.id));
      await linkDesignToProjectDeal(db, project.crmDealId, kitchenDesignId, designName, project.userId);
      await touchProject(db, project.id);
      return {
        kitchenDesignId,
        roomId: room.id,
        planId: plan.id,
        itemCount: items.length,
        totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
        items,
        bathroomFixtureCount: bathroomFixtures.reduce((sum, fixture) => sum + fixture.quantity, 0),
      };
    }),

  saveProjectSettings: multiUnitProtectedProcedure
    .input(finishSettingsInput)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditProjectFinishes(project.status)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Finish and door style choices are locked at this stage. A rejected sample returns the project to the finish step.",
        });
      }
      await validateDoorStyle(db, input.doorStyleId === undefined ? project.doorStyleId : input.doorStyleId);
      const values: Record<string, unknown> = {
        finishType: input.finishType,
        cabinetAssembly: input.cabinetAssembly,
      };
      let finishColor: MultiUnitColorOption | null = null;
      if (input.finishColorCode === null) {
        values.finishColorCode = null;
        values.finishColorName = null;
        values.finishColorHex = null;
      } else if (typeof input.finishColorCode === "string") {
        finishColor = findFinishColor(input.finishType, input.finishColorCode);
        if (!finishColor) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Choose a ${finishStandardLabel(input.finishType)} color from the published list, or use "Request something else".`,
          });
        }
        values.finishColorCode = finishColor.code;
        values.finishColorName = finishColor.name;
        values.finishColorHex = finishColor.hex;
      } else if (input.finishType !== project.finishType) {
        values.finishColorCode = null;
        values.finishColorName = null;
        values.finishColorHex = null;
      }
      if (input.woodSpecies !== undefined) values.woodSpecies = cleanText(input.woodSpecies);
      if (input.doorStyleId !== undefined) values.doorStyleId = input.doorStyleId;
      if (input.countertopProduct !== undefined) {
        values.countertopProductId = input.countertopProduct?.id ?? null;
        values.countertopProductName = input.countertopProduct?.name ?? null;
        values.countertopProductCode = input.countertopProduct?.code ?? null;
      }
      if (input.backsplashProduct !== undefined) {
        values.backsplashProductId = input.backsplashProduct?.id ?? null;
        values.backsplashProductName = input.backsplashProduct?.name ?? null;
        values.backsplashProductCode = input.backsplashProduct?.code ?? null;
      }
      if (input.sinkProduct !== undefined) {
        values.sinkProductId = input.sinkProduct?.id ?? null;
        values.sinkProductName = input.sinkProduct?.name ?? null;
        values.sinkProductCode = input.sinkProduct?.code ?? null;
      }
      if (input.faucetProduct !== undefined) {
        values.faucetProductId = input.faucetProduct?.id ?? null;
        values.faucetProductName = input.faucetProduct?.name ?? null;
        values.faucetProductCode = input.faucetProduct?.code ?? null;
      }
      if (input.flooringProduct !== undefined) {
        values.flooringProductId = input.flooringProduct?.id ?? null;
        values.flooringProductName = input.flooringProduct?.name ?? null;
        values.flooringProductCode = input.flooringProduct?.code ?? null;
      }
      if (input.hardwarePull !== undefined) {
        values.hardwarePullId = input.hardwarePull?.id ?? null;
        values.hardwarePullName = input.hardwarePull?.name ?? null;
        values.hardwarePullSku = input.hardwarePull?.code ?? null;
      }
      if (input.hardwareKnob !== undefined) {
        values.hardwareKnobId = input.hardwareKnob?.id ?? null;
        values.hardwareKnobName = input.hardwareKnob?.name ?? null;
        values.hardwareKnobSku = input.hardwareKnob?.code ?? null;
      }
      await db.update(multiUnitProjects).set(values as never).where(eq(multiUnitProjects.id, project.id));
      let clearedBatchOverrides = 0;
      if (input.finishType !== project.finishType) {
        const affected = await db.select({ id: multiUnitFinishBatches.id }).from(multiUnitFinishBatches)
          .where(eq(multiUnitFinishBatches.projectId, project.id));
        if (affected.length > 0) {
          await db.update(multiUnitFinishBatches).set({
            finishColorCode: null,
            finishName: null,
            finishHex: null,
          }).where(eq(multiUnitFinishBatches.projectId, project.id));
          clearedBatchOverrides = affected.length;
        }
      }
      return { ok: true, finishColor, clearedBatchOverrides };
    }),

  upsertFinishBatch: multiUnitProtectedProcedure
    .input(batchUpsertInput)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditBatches(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Finish batches are locked at this stage." });
      }
      let existingBatch: typeof multiUnitFinishBatches.$inferSelect | null = null;
      if (input.id != null) {
        const [found] = await db.select().from(multiUnitFinishBatches)
          .where(and(eq(multiUnitFinishBatches.id, input.id), eq(multiUnitFinishBatches.projectId, project.id)))
          .limit(1);
        if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Finish batch not found on this project." });
        existingBatch = found;
      }
      const plans = await db.select({
        id: multiUnitFloorPlans.id,
        name: multiUnitFloorPlans.name,
        unitCount: multiUnitFloorPlans.unitCount,
      }).from(multiUnitFloorPlans).where(eq(multiUnitFloorPlans.projectId, project.id));
      const allocationMap = new Map<number, number>();
      for (const allocation of input.allocations) {
        allocationMap.set(allocation.floorPlanId, allocation.units);
      }
      const allocations = Array.from(allocationMap.entries())
        .map(([floorPlanId, units]) => ({ floorPlanId, units }))
        .filter((allocation) => allocation.units > 0);
      for (const allocation of allocations) {
        if (!plans.some((plan) => plan.id === allocation.floorPlanId)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "A batch refers to a floor plan that is not on this project." });
        }
      }
      const projectBatches = await db.select().from(multiUnitFinishBatches)
        .where(eq(multiUnitFinishBatches.projectId, project.id));
      const otherBatches = projectBatches.filter((batch) => batch.id !== input.id);
      const otherBatchIds = otherBatches.map((batch) => batch.id);
      const otherAllocations = otherBatchIds.length > 0
        ? await db.select().from(multiUnitBatchAllocations).where(inArray(multiUnitBatchAllocations.batchId, otherBatchIds))
        : [];
      const error = allocationError(
        plans,
        [
          ...otherBatches.map((batch) => ({
            name: batch.name,
            allocations: otherAllocations.filter((allocation) => allocation.batchId === batch.id)
              .map((allocation) => ({ floorPlanId: allocation.floorPlanId, units: allocation.units })),
          })),
          { name: input.name, allocations },
        ],
      );
      if (error) throw new TRPCError({ code: "BAD_REQUEST", message: error });
      await validateDoorStyle(db, input.doorStyleId === undefined ? existingBatch?.doorStyleId : input.doorStyleId);

      let finishColor: MultiUnitColorOption | null | undefined;
      if (input.finishColorCode === null) {
        finishColor = null;
      } else if (typeof input.finishColorCode === "string") {
        finishColor = findFinishColor(project.finishType, input.finishColorCode);
        if (!finishColor) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Choose a ${finishStandardLabel(project.finishType)} color for this batch, or leave it to inherit the project finish.`,
          });
        }
      }
      const nextFinishCode = finishColor === undefined
        ? existingBatch?.finishColorCode ?? null
        : finishColor?.code ?? null;
      const nextFinishName = finishColor === undefined
        ? existingBatch?.finishName ?? null
        : finishColor?.name ?? null;
      const nextFinishHex = finishColor === undefined
        ? existingBatch?.finishHex ?? null
        : finishColor?.hex ?? null;
      const nextDoorStyleId = input.doorStyleId === undefined
        ? existingBatch?.doorStyleId ?? null
        : input.doorStyleId;
      const nextCountertop = input.countertopProduct === undefined
        ? existingBatch
          ? { id: existingBatch.countertopProductId, name: existingBatch.countertopProductName, code: existingBatch.countertopProductCode }
          : null
        : input.countertopProduct;
      const values = {
        projectId: project.id,
        name: input.name,
        finishColorCode: nextFinishCode,
        finishName: nextFinishName,
        finishHex: nextFinishHex,
        doorStyleId: nextDoorStyleId,
        countertopProductId: nextCountertop?.id ?? null,
        countertopProductName: nextCountertop?.name ?? null,
        countertopProductCode: nextCountertop?.code ?? null,
        notes: input.notes !== undefined ? cleanText(input.notes) : existingBatch?.notes ?? null,
      };
      let batchId = input.id;
      if (batchId != null) {
        await db.update(multiUnitFinishBatches).set(values as never).where(eq(multiUnitFinishBatches.id, batchId));
      } else {
        const nextSort = projectBatches.reduce((max, batch) => Math.max(max, batch.sortOrder), -1) + 1;
        const created = await db.insert(multiUnitFinishBatches).values({
          ...values,
          sortOrder: nextSort,
        } as never);
        batchId = insertedId(created);
      }
      await db.delete(multiUnitBatchAllocations).where(eq(multiUnitBatchAllocations.batchId, batchId));
      if (allocations.length > 0) {
        await db.insert(multiUnitBatchAllocations).values(allocations.map((allocation) => ({
          batchId,
          floorPlanId: allocation.floorPlanId,
          units: allocation.units,
        })));
      }
      await touchProject(db, project.id);
      return { id: batchId };
    }),

  deleteFinishBatch: multiUnitProtectedProcedure
    .input(z.object({ projectId: z.number().int().positive(), batchId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canEditBatches(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Finish batches are locked at this stage." });
      }
      const [batch] = await db.select().from(multiUnitFinishBatches)
        .where(and(eq(multiUnitFinishBatches.id, input.batchId), eq(multiUnitFinishBatches.projectId, project.id)))
        .limit(1);
      if (!batch) throw new TRPCError({ code: "NOT_FOUND", message: "Finish batch not found on this project." });
      await db.delete(multiUnitBatchAllocations).where(eq(multiUnitBatchAllocations.batchId, batch.id));
      await db.delete(multiUnitFinishBatches).where(eq(multiUnitFinishBatches.id, batch.id));
      await touchProject(db, project.id);
      return { ok: true };
    }),

  exportBuildList: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      partnerId: z.number().int().positive().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      const graph = await loadProjectGraph(db, project);
      const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "project";
      if (!input.partnerId) {
        return {
          csv: masterBuildListCsv(project, graph.rollup),
          filename: `${slug}-master-build-list.csv`,
          partnerName: null,
          missingSkuCount: 0,
          missingFinishCount: 0,
          missingDoorStyleCount: 0,
        };
      }
      const [partner] = await db.select().from(multiUnitPartners).where(eq(multiUnitPartners.id, input.partnerId)).limit(1);
      if (!partner) throw new TRPCError({ code: "NOT_FOUND", message: "Factory partner not found." });
      if (partner.partnerType !== "factory") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A factory build list needs a factory partner." });
      }
      if (!isAdminUser(ctx.user) && (!partner.isActive || !partner.isLiveForQuotes)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "That factory is not live for quote requests." });
      }
      const bundle = await loadFactoryMappingBundle(db, partner.id, graph.resolver);
      const missing = countMissingFactoryMappings(graph.rollup, bundle);
      const partnerSlug = partner.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "factory";
      return {
        csv: factoryBuildListCsv(project, graph.rollup, bundle),
        filename: `${slug}-${partnerSlug}-build-list.csv`,
        partnerName: partner.name,
        ...missing,
      };
    }),

  requestSomethingElse: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      description: z.string().trim().min(3).max(2000),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      const created = await db.insert(multiUnitCustomRequests).values({
        projectId: project.id,
        userId: ctx.user.id,
        description: input.description,
      });
      const requestId = insertedId(created);
      let crmDealId = project.crmDealId;
      if (!crmDealId) {
        crmDealId = await ensureProjectCrmDeal(db, {
          project,
          user: ctx.user as unknown as { id: number; name?: string | null; email?: string | null; companyName?: string | null },
        });
      }
      const activityId = await addCrmActivity(
        db,
        crmDealId,
        ctx.user.id,
        `Multi-Unit Builder request for "${project.name}": ${input.description}`,
      );
      if (activityId != null) {
        await db.update(multiUnitCustomRequests).set({ crmActivityId: activityId }).where(eq(multiUnitCustomRequests.id, requestId));
      }
      const staffEmail = process.env.CABINETDEALZ_ADMIN_EMAIL || process.env.ORDER_NOTIFY_EMAIL || process.env.OWNER_EMAIL || "";
      const attempt = await sendPartnerEmail({
        to: staffEmail,
        subject: `Multi-Unit Builder request — ${project.name}`,
        text: [
          "A builder used the Multi-Unit Builder \"Request something else\" box.",
          "",
          `Project: ${project.name} (#${project.id})`,
          `Location: ${project.location ?? "—"}`,
          `Builder: ${ctx.user.name ?? "—"} <${ctx.user.email ?? "—"}>`,
          `Request: ${input.description}`,
          "",
          "The request is saved on the project and as a CRM activity. Follow up with the builder and source the item.",
        ].join("\n"),
      });
      return { id: requestId, crmActivityId: activityId, staffEmailStatus: attempt.status };
    }),

  submitQuoteRequests: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      factoryPartnerIds: z.array(z.number().int().positive()).min(1).max(20),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canSubmitQuoteRequests(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Quote requests are closed at the "${project.status}" stage.` });
      }
      const graph = await loadProjectGraph(db, project);
      const rollup = graph.rollup;
      const products = projectProducts(project);
      const livePartners = await db.select().from(multiUnitPartners)
        .where(and(eq(multiUnitPartners.isActive, true), eq(multiUnitPartners.isLiveForQuotes, true)));
      const partnerById = new Map(livePartners.map((partner) => [partner.id, partner]));
      const factoryIds = Array.from(new Set(input.factoryPartnerIds));
      const selectedFactories: MultiUnitPartner[] = [];
      for (const id of factoryIds) {
        const partner = partnerById.get(id);
        if (!partner || partner.partnerType !== "factory") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "One of the selected factories is not live for quote requests." });
        }
        selectedFactories.push(partner);
      }
      const liveFabricators = livePartners.filter((partner) => partner.partnerType === "countertop_fabricator");
      const liveHardwareSuppliers = livePartners.filter((partner) => partner.partnerType === "hardware_supplier");
      const livePelican = livePartners.filter((partner) => partner.partnerType === "pelican");

      const blockers: string[] = [];
      const finishColor = findFinishColor(project.finishType, project.finishColorCode);
      if (!finishColor) blockers.push("Choose the project finish color.");
      if (project.doorStyleId == null) blockers.push("Choose the project door style.");
      if (project.totalUnitCount <= 0) blockers.push("Set the project's total unit count.");
      if (rollup.designedUnits !== project.totalUnitCount) {
        blockers.push(`Floor plans must account for all ${project.totalUnitCount} project units (currently ${rollup.designedUnits}).`);
      }
      for (const plan of graph.plans) {
        if (plan.unitCount <= 0) continue;
        const rooms = graph.roomsByPlan.get(plan.id) ?? [];
        if (rooms.length === 0) {
          blockers.push(`Add at least one room to "${plan.name}" before submitting.`);
          continue;
        }
        for (const room of rooms) {
          if (!room.designSavedAt) {
            blockers.push(`Design "${room.name}" in "${plan.name}", or remove the room before submitting.`);
          }
        }
      }
      const invalidAllocations = allocationError(
        graph.plans,
        graph.batches.map((batch) => ({
          id: batch.id,
          name: batch.name,
          allocations: graph.allocationsByBatch.get(batch.id) ?? [],
        })),
      );
      if (invalidAllocations) blockers.push(invalidAllocations);
      if (rollup.totalCabinets <= 0) blockers.push("There are no cabinets in the order yet.");
      if (rollup.totalCountertopSqFt > 0 && !products.countertop) blockers.push("Choose the quartz countertop color before requesting quotes.");
      if (rollup.sinkCount > 0 && !products.sink) blockers.push("Choose the kitchen sink before requesting quotes.");
      if (rollup.faucetCount > 0 && !products.faucet) blockers.push("Choose the kitchen faucet before requesting quotes.");
      if (rollup.hardwareKnobs > 0 && !products.hardwareKnob) blockers.push("Choose the cabinet knob before requesting quotes.");
      if (rollup.hardwarePulls + rollup.hardwareCupPulls > 0 && !products.hardwarePull) blockers.push("Choose the cabinet pull before requesting quotes.");
      if (rollup.totalCountertopSqFt > 0 && liveFabricators.length === 0) {
        blockers.push("No live countertop fabricator is configured. An admin must add one under Multi-Unit Builder partner settings.");
      }
      if (rollup.hardwareKnobs + rollup.hardwarePulls + rollup.hardwareCupPulls > 0 && liveHardwareSuppliers.length === 0) {
        blockers.push("No live hardware supplier is configured for quote requests.");
      }
      const pelicanNeeded = Boolean(
        (products.backsplash && rollup.backsplashSqFt > 0)
        || (products.sink && rollup.sinkCount > 0)
        || (products.faucet && rollup.faucetCount > 0)
        || (products.flooring && rollup.flooringSqFt > 0)
        || rollup.bathroomFixtureCount > 0,
      );
      if (pelicanNeeded && livePelican.length === 0) {
        blockers.push("No live Pelican partner is configured for quote requests.");
      }
      for (const factory of selectedFactories) {
        const capacity = project.cabinetAssembly === "assembled"
          ? factory.assembledCabinetsPerContainer
          : factory.flatPackCabinetsPerContainer ?? 700;
        if (!capacity || capacity <= 0) {
          blockers.push(`${factory.name} has no assembled-cabinet container count on file.`);
          continue;
        }
        const minimumCabinets = capacity * Math.max(1, factory.minimumContainerLoads);
        if (rollup.totalCabinets < minimumCabinets) {
          blockers.push(`${factory.name} needs at least ${minimumCabinets} cabinets (${Math.max(1, factory.minimumContainerLoads)} container load${factory.minimumContainerLoads === 1 ? "" : "s"}); this order has ${rollup.totalCabinets}.`);
        }
      }
      if (blockers.length > 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: blockers.slice(0, 4).join(" ") });
      }

      const slugFor = (value: string, max = 60) =>
        value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, max) || "project";
      const projectSlug = slugFor(project.name);
      const finishLine = `${project.finishType === "paint" ? "Paint" : "Stain"} — ${finishStandardLabel(project.finishType)} ${finishColor!.code} ${finishColor!.name}; door style ${graph.doorStyleNames.get(project.doorStyleId!) ?? "selected"}.`;
      const batchSummary = rollup.batches
        .filter((batch) => batch.totalUnits > 0)
        .map((batch) => `${batch.name}: ${batch.totalUnits} units, ${batch.totalCabinets} cabinets, ${finishStandardLabel(batch.finishType)} ${batch.finishCode ?? "not set"} ${batch.finishName ?? ""}, door style ${batch.doorStyleName ?? "project style"}`)
        .join("\n");
      const containerText = rollup.container.containers == null
        ? "not available until the factory confirms assembled-cabinet capacity"
        : `${rollup.container.containers} (estimate only; factory/shipper confirms)`;
      const selectedFactoryIds = new Set(selectedFactories.map((factory) => factory.id));
      const sentRequests: Array<{ id: number; kind: string; partnerId: number; emailStatus: string }> = [];
      type LaneSummary = { kind: string; partner: string; partnerId: number; emailStatus: string; recordId?: number };
      const lanes: LaneSummary[] = [];

      const recordRequest = async (args: {
        partner: MultiUnitPartner;
        kind: "factory" | "countertop" | "hardware" | "pelican";
        payload: Record<string, unknown>;
        subject: string;
        body: string;
        attachment?: { filename: string; content: string };
        emailTo?: string | null;
      }) => {
        const to = args.emailTo
          ?? args.partner.contactEmail
          ?? (args.partner.partnerType === "pelican" ? process.env.PELICAN_QUOTE_EMAIL ?? null : null);
        const attempt = await sendPartnerEmail({
          to,
          subject: args.subject,
          text: args.body,
          attachments: args.attachment ? [{
            filename: args.attachment.filename,
            content: args.attachment.content,
            contentType: "text/csv",
          }] : undefined,
        });
        const inserted = await db.insert(multiUnitQuoteRequests).values({
          projectId: project.id,
          partnerId: args.partner.id,
          kind: args.kind,
          status: "sent",
          sentAt: new Date(),
          payload: args.payload as never,
          emailStatus: attempt.status,
          emailError: attempt.error,
          createdByUserId: ctx.user.id,
        });
        const id = insertedId(inserted);
        sentRequests.push({ id, kind: args.kind, partnerId: args.partner.id, emailStatus: attempt.status });
        lanes.push({ kind: args.kind, partner: args.partner.name, partnerId: args.partner.id, emailStatus: attempt.status, recordId: id });
        return id;
      };

      // 1) The same cabinet build list to every selected partner factory, in
      // that factory's own SKUs and finish/door-style names.
      for (const factory of selectedFactories) {
        const bundle = await loadFactoryMappingBundle(db, factory.id, graph.resolver);
        const missing = countMissingFactoryMappings(rollup, bundle);
        const csv = factoryBuildListCsv(project, rollup, bundle);
        const body = [
          `Hello ${factory.name},`,
          "",
          `Old Guys Cabinetry is requesting a factory quote for the multi-unit project "${project.name}" (${project.location ?? "location not provided"}).`,
          "",
          `Project type: ${project.projectType}`,
          `Floor-plan units: ${rollup.designedUnits}`,
          `Total cabinets: ${rollup.totalCabinets}`,
          `Container estimate: ${containerText}`,
          `Project finish: ${finishLine}`,
          "",
          "Finish batches:",
          batchSummary || "Project finish only",
          "",
          "The attached build list is the platform master build list converted to your SKUs, factory finish names and factory door-style names. The same master build list is being sent to the other selected partner factories. No prices are shown to the builder.",
          "",
          `Missing mappings on this build list: ${missing.missingSkuCount} SKU, ${missing.missingFinishCount} finish, ${missing.missingDoorStyleCount} door style. Please quote the items you can supply.`,
          "",
          "Please reply with lead time, the confirmed container count and your quote. The price is agreed between the builder and the factory; Old Guys Cabinetry does not display it in the builder view.",
          "",
          "Old Guys Cabinetry",
        ].join("\n");
        await recordRequest({
          partner: factory,
          kind: "factory",
          subject: `Multi-Unit Builder quote request — ${project.name} (${rollup.totalCabinets} cabinets)`,
          body,
          attachment: { filename: `${projectSlug}-${slugFor(factory.name, 40)}-build-list.csv`, content: csv },
          payload: {
            totalCabinets: rollup.totalCabinets,
            designedUnits: rollup.designedUnits,
            containerEstimate: rollup.container.containers,
            batches: rollup.batches.map((batch) => ({
              name: batch.name,
              units: batch.totalUnits,
              cabinets: batch.totalCabinets,
              finishType: batch.finishType,
              finishCode: batch.finishCode,
              finishName: batch.finishName,
              doorStyleId: batch.doorStyleId,
              doorStyleName: batch.doorStyleName,
            })),
            missingSkuCount: missing.missingSkuCount,
            missingFinishCount: missing.missingFinishCount,
            missingDoorStyleCount: missing.missingDoorStyleCount,
          },
        });
      }

      // 2) Countertop: the existing countertop quote flow receives one quote
      // per countertop product. Slabs are pooled across all units.
      const countertopGroups = rollup.countertopTotals.filter((group) => group.squareFeet > 0 || group.slabs > 0);
      if (countertopGroups.length > 0) {
        for (const group of countertopGroups) {
          await db.insert(countertopQuotes).values({
            userId: project.userId,
            contactName: ctx.user.name ?? null,
            contactEmail: ctx.user.email ?? null,
            jobSiteAddress: project.location ?? null,
            material: group.product?.name ?? "Quartz",
            squareFeet: String(group.squareFeet.toFixed(2)),
            linearFeet: String((group.linearFeet ?? 0).toFixed(2)),
            hasIsland: false,
            notes: `Multi-Unit Builder project #${project.id} — ${project.name}. Estimated ${group.slabs} whole slabs for ${group.percentOfUnits}% of units. Slab count is pooled across all units and confirmed by the fabricator.`,
            sourceType: "form",
            countertopPlan: {
              multiUnitProjectId: project.id,
              product: group.product,
              slabs: group.slabs,
              squareFeet: group.squareFeet,
              percentOfUnits: group.percentOfUnits,
              batches: rollup.batches.filter((batch) => (batch.countertopProduct?.id ?? "") === (group.product?.id ?? "")).map((batch) => ({
                name: batch.name,
                units: batch.totalUnits,
                slabs: batch.countertopSlabs,
              })),
            } as never,
          } as never);
        }
        const countertopBody = [
          `Hello,`,
          "",
          `Old Guys Cabinetry is requesting a countertop quote for the multi-unit project "${project.name}" (${project.location ?? "location not provided"}).`,
          "",
          ...countertopGroups.map((group) => `${group.product?.name ?? "Quartz"}: ${group.slabs} estimated whole slabs, ${group.squareFeet} sq ft, covering ${group.percentOfUnits}% of units`),
          "",
          "This countertop quote is separate from the cabinet factory build list and is not billed as part of the cabinet order. Slabs are pooled across every floor plan and unit count. Please return installed pricing and the final slab count.",
          "",
          "Old Guys Cabinetry",
        ].join("\n");
        for (const fabricator of liveFabricators) {
          await recordRequest({
            partner: fabricator,
            kind: "countertop",
            subject: `Countertop quote request — ${project.name} (${rollup.totalCountertopSlabs} estimated slabs)`,
            body: countertopBody,
            payload: {
              totalSlabs: rollup.totalCountertopSlabs,
              totalSquareFeet: rollup.totalCountertopSqFt,
              groups: countertopGroups,
              separateFromCabinetOrder: true,
            },
          });
        }
      }

      // 3) Hardware, piece counts by hardware item.
      const hardwareNeeded = rollup.hardwareKnobs + rollup.hardwarePulls + rollup.hardwareCupPulls > 0;
      if (hardwareNeeded && liveHardwareSuppliers.length > 0) {
        const hardwareBody = [
          "Hello,",
          "",
          `Old Guys Cabinetry is requesting a hardware quote for the multi-unit project "${project.name}".`,
          "",
          ...rollup.hardwareTotals.map((entry) => `${entry.item?.name ?? "Hardware"}: ${entry.quantity} pieces (${entry.pieces.knobs} knobs, ${entry.pieces.pulls} pulls, ${entry.pieces.cupPulls} cup pulls)`),
          "",
          "Hardware does not ship with the cabinets. It is a separate supplier order; please return piece pricing and lead time. The builder does not see prices in the design view.",
          "",
          "Old Guys Cabinetry",
        ].join("\n");
        for (const supplier of liveHardwareSuppliers) {
          await recordRequest({
            partner: supplier,
            kind: "hardware",
            subject: `Hardware quote request — ${project.name} (${rollup.hardwareKnobs + rollup.hardwarePulls + rollup.hardwareCupPulls} pieces)`,
            body: hardwareBody,
            payload: {
              hardwareTotals: rollup.hardwareTotals,
              separateFromCabinetOrder: true,
            },
          });
        }
      }

      // 4) Pelican container order: backsplash, sink, faucet and flooring.
      const pelican: {
        backsplash?: { product: typeof products.backsplash; squareFeet: number };
        sink?: { product: typeof products.sink; count: number };
        faucet?: { product: typeof products.faucet; count: number };
        flooring?: { product: typeof products.flooring; squareFeet: number };
        bathroomFixtures?: MultiUnitBathroomFixtureLine[];
      } = {};
      if (products.backsplash && rollup.backsplashSqFt > 0) pelican.backsplash = { product: products.backsplash, squareFeet: rollup.backsplashSqFt };
      if (products.sink && rollup.sinkCount > 0) pelican.sink = { product: products.sink, count: rollup.sinkCount };
      if (products.faucet && rollup.faucetCount > 0) pelican.faucet = { product: products.faucet, count: rollup.faucetCount };
      if (products.flooring && rollup.flooringSqFt > 0) pelican.flooring = { product: products.flooring, squareFeet: rollup.flooringSqFt };
      if (rollup.bathroomFixtures.length > 0) pelican.bathroomFixtures = rollup.bathroomFixtures;
      if (Object.keys(pelican).length > 0) {
        const pelicanBody = [
          "Hello,",
          "",
          `Old Guys Cabinetry is requesting a Pelican container order quote for the multi-unit project "${project.name}" (${project.location ?? "location not provided"}).`,
          "",
          pelican.backsplash ? `Backsplash: ${pelican.backsplash.product?.name} — ${pelican.backsplash.squareFeet} sq ft` : null,
          pelican.sink ? `Sink: ${pelican.sink.product?.name} — ${pelican.sink.count} pieces` : null,
          pelican.faucet ? `Faucet: ${pelican.faucet.product?.name} — ${pelican.faucet.count} pieces` : null,
          pelican.flooring ? `Flooring: ${pelican.flooring.product?.name} — ${pelican.flooring.squareFeet} sq ft` : null,
          ...(pelican.bathroomFixtures?.length
            ? [
                "",
                "Bathroom fixtures:",
                ...pelican.bathroomFixtures.map((fixture) =>
                  `${bathroomFixtureKindLabel(fixture.kind)}: ${fixture.product.name}${fixture.product.code ? ` (${fixture.product.code})` : ""} — ${fixture.quantity} pieces`),
              ]
            : []),
          "",
          "This is a separate Pelican order, not part of the cabinet factory build list. These items are ordered by the container load. Please return installed pricing, container loading and lead time. The builder does not see prices in the design view.",
          "",
          "Old Guys Cabinetry",
        ].filter((line): line is string => line != null).join("\n");
        for (const partner of livePelican) {
          await recordRequest({
            partner,
            kind: "pelican",
            subject: `Pelican container quote — ${project.name}`,
            body: pelicanBody,
            payload: {
              ...pelican,
              separateFromCabinetOrder: true,
              orderedByContainerLoad: true,
            },
          });
        }
      }

      await db.update(multiUnitProjects).set({
        status: "quote_requested",
        updatedAt: new Date(),
      }).where(eq(multiUnitProjects.id, project.id));
      const laneSummary = lanes.reduce<Record<string, number>>((counts, lane) => {
        counts[lane.kind] = (counts[lane.kind] ?? 0) + 1;
        return counts;
      }, {});
      await addCrmActivity(
        db,
        project.crmDealId,
        ctx.user.id,
        `Quote requests sent for "${project.name}" (${rollup.totalCabinets} cabinets across ${rollup.designedUnits} units). Lanes: ${Object.entries(laneSummary).map(([kind, count]) => `${count} ${kind}`).join(", ") || "none"}.`,
      );
      return {
        quoteRequestCount: sentRequests.length,
        lanes,
        countertopQuoteCount: countertopGroups.length,
      };
    }),

  approveSample: multiUnitProtectedProcedure
    .input(z.object({ projectId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (project.userId !== ctx.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "The builder approves the sample." });
      }
      if (!canApproveSample(project.status, project.sampleStatus)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The sample must be shipped before it can be approved." });
      }
      const [sample] = await db.select().from(multiUnitSamples)
        .where(eq(multiUnitSamples.projectId, project.id)).orderBy(desc(multiUnitSamples.id)).limit(1);
      if (!sample || sample.status !== "shipped") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "There is no shipped sample to approve." });
      }
      const now = new Date();
      await db.update(multiUnitSamples).set({ status: "approved", approvedAt: now }).where(eq(multiUnitSamples.id, sample.id));
      await db.update(multiUnitProjects).set({
        status: nextProjectStatusAfterSampleApproval(),
        sampleStatus: "approved",
      }).where(eq(multiUnitProjects.id, project.id));
      await addCrmActivity(
        db,
        project.crmDealId,
        ctx.user.id,
        `Sample round ${sample.round} approved for "${project.name}". The order can now be released to production.`,
      );
      return { ok: true };
    }),

  rejectSample: multiUnitProtectedProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      reason: z.string().trim().min(3).max(2000),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (project.userId !== ctx.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "The builder rejects the sample." });
      }
      if (!canRejectSample(project.status, project.sampleStatus)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The sample must be shipped before it can be rejected." });
      }
      const [sample] = await db.select().from(multiUnitSamples)
        .where(eq(multiUnitSamples.projectId, project.id)).orderBy(desc(multiUnitSamples.id)).limit(1);
      if (!sample || sample.status !== "shipped") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "There is no shipped sample to reject." });
      }
      const now = new Date();
      await db.update(multiUnitSamples).set({
        status: "rejected",
        rejectedAt: now,
        rejectionReason: input.reason,
      }).where(eq(multiUnitSamples.id, sample.id));
      await db.update(multiUnitProjects).set({
        status: nextProjectStatusAfterSampleRejection(),
        sampleStatus: "rejected",
      }).where(eq(multiUnitProjects.id, project.id));
      await addCrmActivity(
        db,
        project.crmDealId,
        ctx.user.id,
        `Sample round ${sample.round} rejected for "${project.name}". Reason: ${input.reason}. The project returns to finish/door-style choice.`,
      );
      return { ok: true };
    }),

  adminListPartners: adminProcedure.query(async () => {
    const db = await requireDb();
    const [partners, skuMaps, finishMaps, doorStyleMaps, styles] = await Promise.all([
      db.select().from(multiUnitPartners).orderBy(asc(multiUnitPartners.name)),
      db.select().from(multiUnitFactorySkuMap).orderBy(asc(multiUnitFactorySkuMap.partnerId), asc(multiUnitFactorySkuMap.masterCode)),
      db.select().from(multiUnitFactoryFinishMap).orderBy(asc(multiUnitFactoryFinishMap.partnerId), asc(multiUnitFactoryFinishMap.finishColorCode)),
      db.select().from(multiUnitFactoryDoorStyleMap).orderBy(asc(multiUnitFactoryDoorStyleMap.partnerId), asc(multiUnitFactoryDoorStyleMap.doorStyleId)),
      db.select({
        id: doorStyles.id,
        ourName: doorStyles.ourName,
        aliasName: doorStyles.aliasName,
        styleCode: doorStyles.styleCode,
        doorStyle: doorStyles.doorStyle,
      }).from(doorStyles).orderBy(asc(doorStyles.ourName)),
    ]);
    return {
      partners,
      skuMaps,
      finishMaps,
      doorStyleMaps,
      doorStyles: styles.map((style) => ({
        id: style.id,
        name: style.ourName?.trim() || style.aliasName?.trim() || style.styleCode?.trim() || style.doorStyle?.trim() || `Door style ${style.id}`,
      })),
    };
  }),

  adminUpsertPartner: adminProcedure
    .input(z.object({
      id: z.number().int().positive().optional(),
      name: z.string().trim().min(2).max(200),
      partnerType: z.enum(MULTI_UNIT_PARTNER_TYPES),
      legalName: nullableTrimmed(256),
      contactName: nullableTrimmed(200),
      contactEmail: z.string().trim().email().max(320).nullable().optional(),
      phone: nullableTrimmed(64),
      country: nullableTrimmed(64),
      isActive: z.boolean().default(true),
      isLiveForQuotes: z.boolean().default(false),
      commissionRateBps: z.number().int().min(0).max(10_000).nullable().optional(),
      minimumContainerLoads: z.number().int().min(1).max(500).default(1),
      flatPackCabinetsPerContainer: z.number().int().min(0).max(100_000).nullable().optional(),
      assembledCabinetsPerContainer: z.number().int().min(0).max(100_000).nullable().optional(),
      notes: nullableTrimmed(4000),
    }))
    .mutation(async ({ input }) => {
      const db = await requireDb();
      const values = {
        name: input.name,
        partnerType: input.partnerType,
        legalName: cleanText(input.legalName),
        contactName: cleanText(input.contactName),
        contactEmail: cleanText(input.contactEmail),
        phone: cleanText(input.phone),
        country: cleanText(input.country),
        isActive: input.isActive,
        isLiveForQuotes: input.isLiveForQuotes,
        commissionRateBps: input.commissionRateBps ?? null,
        minimumContainerLoads: input.minimumContainerLoads,
        flatPackCabinetsPerContainer: input.flatPackCabinetsPerContainer ?? (input.partnerType === "factory" ? 700 : null),
        assembledCabinetsPerContainer: input.assembledCabinetsPerContainer ?? null,
        notes: cleanText(input.notes),
      };
      if (input.id != null) {
        const [existing] = await db.select({ id: multiUnitPartners.id }).from(multiUnitPartners).where(eq(multiUnitPartners.id, input.id)).limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Partner not found." });
        await db.update(multiUnitPartners).set(values).where(eq(multiUnitPartners.id, input.id));
        return { id: input.id };
      }
      const result = await db.insert(multiUnitPartners).values(values);
      return { id: insertedId(result) };
    }),

  adminUpsertFactorySku: adminProcedure
    .input(z.object({
      partnerId: z.number().int().positive(),
      masterCode: z.string().trim().min(1).max(64),
      factorySku: z.string().trim().min(1).max(64),
      factoryDescription: nullableTrimmed(256),
      isActive: z.boolean().default(true),
      notes: nullableTrimmed(2000),
    }))
    .mutation(async ({ input }) => {
      const db = await requireDb();
      const [partner] = await db.select().from(multiUnitPartners).where(eq(multiUnitPartners.id, input.partnerId)).limit(1);
      if (!partner) throw new TRPCError({ code: "NOT_FOUND", message: "Partner not found." });
      if (partner.partnerType !== "factory") throw new TRPCError({ code: "BAD_REQUEST", message: "Factory SKU mappings belong to a factory partner." });
      const lookup = await loadCabinetLookup(db);
      const masterCode = lookup.resolver.resolveCode(input.masterCode);
      const [existing] = await db.select().from(multiUnitFactorySkuMap)
        .where(and(eq(multiUnitFactorySkuMap.partnerId, input.partnerId), eq(multiUnitFactorySkuMap.masterCode, masterCode)))
        .limit(1);
      const values = {
        partnerId: input.partnerId,
        masterCode,
        factorySku: input.factorySku,
        factoryDescription: cleanText(input.factoryDescription),
        isActive: input.isActive,
        notes: cleanText(input.notes),
      };
      if (existing) {
        await db.update(multiUnitFactorySkuMap).set(values).where(eq(multiUnitFactorySkuMap.id, existing.id));
        return { id: existing.id, masterCode };
      }
      const result = await db.insert(multiUnitFactorySkuMap).values(values);
      return { id: insertedId(result), masterCode };
    }),

  adminDeleteFactorySku: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input }) => {
      const db = await requireDb();
      await db.delete(multiUnitFactorySkuMap).where(eq(multiUnitFactorySkuMap.id, input.id));
      return { ok: true };
    }),

  adminUpsertFactoryFinish: adminProcedure
    .input(z.object({
      partnerId: z.number().int().positive(),
      finishType: z.enum(MULTI_UNIT_FINISH_TYPES),
      finishColorCode: z.string().trim().min(1).max(32),
      doorStyleId: z.number().int().positive().nullable().optional(),
      factoryFinishCode: nullableTrimmed(64),
      factoryFinishName: z.string().trim().min(1).max(160),
      approvalStatus: z.enum(["draft", "approved", "rejected"]).default("draft"),
      notes: nullableTrimmed(2000),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const [partner] = await db.select().from(multiUnitPartners).where(eq(multiUnitPartners.id, input.partnerId)).limit(1);
      if (!partner) throw new TRPCError({ code: "NOT_FOUND", message: "Partner not found." });
      if (partner.partnerType !== "factory") throw new TRPCError({ code: "BAD_REQUEST", message: "Factory finish mappings belong to a factory partner." });
      const color = findFinishColor(input.finishType, input.finishColorCode);
      if (!color) throw new TRPCError({ code: "BAD_REQUEST", message: "That color is not in the published finish standard." });
      await validateDoorStyle(db, input.doorStyleId);
      const finishType = input.finishType;
      const doorStyleId = input.doorStyleId ?? null;
      const [existing] = await db.select().from(multiUnitFactoryFinishMap)
        .where(and(
          eq(multiUnitFactoryFinishMap.partnerId, input.partnerId),
          eq(multiUnitFactoryFinishMap.finishType, finishType),
          eq(multiUnitFactoryFinishMap.finishColorCode, color.code),
          doorStyleId == null
            ? isNull(multiUnitFactoryFinishMap.doorStyleId)
            : eq(multiUnitFactoryFinishMap.doorStyleId, doorStyleId),
        ))
        .limit(1);
      const values = {
        partnerId: input.partnerId,
        finishType,
        finishColorCode: color.code,
        finishColorName: color.name,
        doorStyleId,
        factoryFinishCode: cleanText(input.factoryFinishCode),
        factoryFinishName: input.factoryFinishName,
        approvalStatus: input.approvalStatus,
        approvedByUserId: input.approvalStatus === "approved" ? ctx.user.id : null,
        approvedAt: input.approvalStatus === "approved" ? new Date() : null,
        notes: cleanText(input.notes),
      };
      if (existing) {
        await db.update(multiUnitFactoryFinishMap).set(values).where(eq(multiUnitFactoryFinishMap.id, existing.id));
        return { id: existing.id };
      }
      const result = await db.insert(multiUnitFactoryFinishMap).values(values);
      return { id: insertedId(result) };
    }),

  adminDeleteFactoryFinish: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input }) => {
      const db = await requireDb();
      await db.delete(multiUnitFactoryFinishMap).where(eq(multiUnitFactoryFinishMap.id, input.id));
      return { ok: true };
    }),

  adminUpsertFactoryDoorStyle: adminProcedure
    .input(z.object({
      partnerId: z.number().int().positive(),
      doorStyleId: z.number().int().positive(),
      factoryDoorStyleCode: nullableTrimmed(64),
      factoryDoorStyleName: z.string().trim().min(1).max(160),
      approvalStatus: z.enum(["draft", "approved", "rejected"]).default("draft"),
      notes: nullableTrimmed(2000),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const [partner] = await db.select().from(multiUnitPartners).where(eq(multiUnitPartners.id, input.partnerId)).limit(1);
      if (!partner) throw new TRPCError({ code: "NOT_FOUND", message: "Partner not found." });
      if (partner.partnerType !== "factory") throw new TRPCError({ code: "BAD_REQUEST", message: "Factory door-style mappings belong to a factory partner." });
      await validateDoorStyle(db, input.doorStyleId);
      const [existing] = await db.select().from(multiUnitFactoryDoorStyleMap)
        .where(and(
          eq(multiUnitFactoryDoorStyleMap.partnerId, input.partnerId),
          eq(multiUnitFactoryDoorStyleMap.doorStyleId, input.doorStyleId),
        ))
        .limit(1);
      const values = {
        partnerId: input.partnerId,
        doorStyleId: input.doorStyleId,
        factoryDoorStyleCode: cleanText(input.factoryDoorStyleCode),
        factoryDoorStyleName: input.factoryDoorStyleName,
        approvalStatus: input.approvalStatus,
        approvedByUserId: input.approvalStatus === "approved" ? ctx.user.id : null,
        approvedAt: input.approvalStatus === "approved" ? new Date() : null,
        notes: cleanText(input.notes),
      };
      if (existing) {
        await db.update(multiUnitFactoryDoorStyleMap).set(values).where(eq(multiUnitFactoryDoorStyleMap.id, existing.id));
        return { id: existing.id };
      }
      const result = await db.insert(multiUnitFactoryDoorStyleMap).values(values);
      return { id: insertedId(result) };
    }),

  adminDeleteFactoryDoorStyle: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input }) => {
      const db = await requireDb();
      await db.delete(multiUnitFactoryDoorStyleMap).where(eq(multiUnitFactoryDoorStyleMap.id, input.id));
      return { ok: true };
    }),

  adminMarkPriceAgreed: adminProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      factoryPartnerId: z.number().int().positive(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (project.status !== "quote_requested") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Price can be agreed only after quote requests have been sent." });
      }
      const [factory] = await db.select().from(multiUnitPartners).where(eq(multiUnitPartners.id, input.factoryPartnerId)).limit(1);
      if (!factory || factory.partnerType !== "factory") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Award the order to a factory partner." });
      }
      const now = new Date();
      await db.update(multiUnitProjects).set({
        status: "price_agreed",
        awardedFactoryPartnerId: factory.id,
        priceAgreedAt: now,
      }).where(eq(multiUnitProjects.id, project.id));
      await db.update(multiUnitQuoteRequests).set({
        status: "accepted",
        respondedAt: now,
      }).where(and(
        eq(multiUnitQuoteRequests.projectId, project.id),
        eq(multiUnitQuoteRequests.partnerId, factory.id),
        eq(multiUnitQuoteRequests.kind, "factory"),
      ));
      if (project.crmDealId) {
        await db.update(crmDeals).set({ stage: "quoted" }).where(eq(crmDeals.id, project.crmDealId));
      }
      await addCrmActivity(
        db,
        project.crmDealId,
        ctx.user.id,
        `Price agreed for "${project.name}" with ${factory.name}. Next step: factory door sample.`,
      );
      return { ok: true, awardedFactoryPartnerId: factory.id };
    }),

  adminRequestSample: adminProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      partnerId: z.number().int().positive().nullable().optional(),
      dueAt: z.string().datetime().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canRequestQuoteSample(project.status)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A sample can be requested only after the price is agreed." });
      }
      if (project.doorStyleId == null) throw new TRPCError({ code: "BAD_REQUEST", message: "The project needs a door style before a sample can be made." });
      const color = findFinishColor(project.finishType, project.finishColorCode);
      if (!color) throw new TRPCError({ code: "BAD_REQUEST", message: "The project needs a finish color before a sample can be made." });
      const partnerId = input.partnerId ?? project.awardedFactoryPartnerId;
      if (partnerId == null) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the factory that will make the sample." });
      const [factory] = await db.select().from(multiUnitPartners).where(eq(multiUnitPartners.id, partnerId)).limit(1);
      if (!factory || factory.partnerType !== "factory") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Samples are made by a factory partner." });
      }
      const [finishRows, priorSamples] = await Promise.all([
        db.select().from(multiUnitFactoryFinishMap).where(and(
          eq(multiUnitFactoryFinishMap.partnerId, factory.id),
          eq(multiUnitFactoryFinishMap.finishType, project.finishType),
        )),
        db.select({ round: multiUnitSamples.round }).from(multiUnitSamples).where(eq(multiUnitSamples.projectId, project.id)),
      ]);
      const applicable = finishRows.filter((row) =>
        normalizeMultiUnitFinishCode(row.finishColorCode) === normalizeMultiUnitFinishCode(color.code)
        && (row.doorStyleId == null || row.doorStyleId === project.doorStyleId));
      const mapped = applicable.find((row) => row.approvalStatus === "approved")
        ?? applicable.find((row) => row.doorStyleId === project.doorStyleId)
        ?? applicable.find((row) => row.doorStyleId == null)
        ?? null;
      const round = priorSamples.reduce((max, row) => Math.max(max, row.round), 0) + 1;
      let dueAt: Date | null = null;
      if (input.dueAt) {
        const parsed = new Date(input.dueAt);
        if (Number.isNaN(parsed.getTime())) throw new TRPCError({ code: "BAD_REQUEST", message: "The approval deadline is not a valid date." });
        dueAt = parsed;
      }
      const created = await db.insert(multiUnitSamples).values({
        projectId: project.id,
        partnerId: factory.id,
        round,
        status: "in_production",
        doorStyleId: project.doorStyleId,
        finishType: project.finishType,
        finishColorCode: color.code,
        finishColorName: color.name,
        factoryFinishName: mapped?.factoryFinishName ?? null,
        dueAt,
      });
      await db.update(multiUnitProjects).set({
        status: "sample_in_production",
        sampleStatus: "in_production",
        awardedFactoryPartnerId: factory.id,
      }).where(eq(multiUnitProjects.id, project.id));
      await addCrmActivity(
        db,
        project.crmDealId,
        ctx.user.id,
        `Door sample round ${round} requested from ${factory.name} for "${project.name}": ${color.code} ${color.name}${mapped ? `, factory finish ${mapped.factoryFinishName}` : ""}, door style #${project.doorStyleId}.`,
      );
      return { id: insertedId(created), round, factoryFinishName: mapped?.factoryFinishName ?? null };
    }),

  adminMarkSampleShipped: adminProcedure
    .input(z.object({
      projectId: z.number().int().positive(),
      sampleId: z.number().int().positive().optional(),
      trackingNumber: nullableTrimmed(160),
      carrier: nullableTrimmed(80),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (project.status !== "sample_in_production") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Only a sample in production can be marked shipped." });
      }
      const [sample] = await db.select().from(multiUnitSamples)
        .where(input.sampleId != null
          ? and(eq(multiUnitSamples.projectId, project.id), eq(multiUnitSamples.id, input.sampleId))
          : eq(multiUnitSamples.projectId, project.id))
        .orderBy(desc(multiUnitSamples.id)).limit(1);
      if (!sample || sample.status !== "in_production") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "There is no sample in production to ship." });
      }
      const now = new Date();
      await db.update(multiUnitSamples).set({
        status: "shipped",
        shippedAt: now,
        trackingNumber: cleanText(input.trackingNumber),
        carrier: cleanText(input.carrier),
      }).where(eq(multiUnitSamples.id, sample.id));
      await db.update(multiUnitProjects).set({
        status: "sample_shipped",
        sampleStatus: "shipped",
      }).where(eq(multiUnitProjects.id, project.id));
      await addCrmActivity(
        db,
        project.crmDealId,
        ctx.user.id,
        `Sample round ${sample.round} marked shipped for "${project.name}"${input.trackingNumber ? ` (tracking ${input.trackingNumber})` : ""}. Awaiting builder approval.`,
      );
      return { ok: true };
    }),

  adminReleaseToProduction: adminProcedure
    .input(z.object({ projectId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const project = await loadVisibleProject(db, input.projectId, ctx.user);
      if (!canReleaseToProduction(project.status, project.sampleStatus)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "The order cannot be released to production without a sample approved by the builder.",
        });
      }
      const [currentSample] = await db.select().from(multiUnitSamples)
        .where(eq(multiUnitSamples.projectId, project.id)).orderBy(desc(multiUnitSamples.id)).limit(1);
      if (!currentSample || currentSample.status !== "approved") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The current sample is not approved." });
      }
      await db.update(multiUnitProjects).set({ status: "released_to_production" }).where(eq(multiUnitProjects.id, project.id));
      if (project.crmDealId) {
        await db.update(crmDeals).set({ stage: "won", closedAt: new Date() }).where(eq(crmDeals.id, project.crmDealId));
      }
      await addCrmActivity(
        db,
        project.crmDealId,
        ctx.user.id,
        `Order for "${project.name}" released to production at ${project.awardedFactoryPartnerId != null ? project.awardedFactoryPartnerId : "the awarded factory"}.`,
      );
      return { ok: true };
    }),
});
