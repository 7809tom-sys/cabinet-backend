import { and, asc, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { getDb } from "../db";
import {
  cabinetAliases,
  cabinetCodeEquivalences,
  cabinets,
  crmActivities,
  crmDealDesigns,
  crmDeals,
  doorStyles,
  multiUnitBatchAllocations,
  multiUnitFinishBatches,
  multiUnitFactoryDoorStyleMap,
  multiUnitFactoryFinishMap,
  multiUnitFactorySkuMap,
  multiUnitFloorPlanRooms,
  multiUnitFloorPlans,
  multiUnitPartners,
  multiUnitProjects,
  multiUnitRoomItems,
  skuMasterAliases,
  type MultiUnitFinishBatch,
  type MultiUnitFloorPlan,
  type MultiUnitFloorPlanRoom,
  type MultiUnitPartner,
  type MultiUnitProject,
  type MultiUnitRoomItem,
} from "../../drizzle/schema";
import {
  buildMultiUnitBuildListCsv,
  computeMultiUnitRollup,
  mergeMultiUnitBathroomFixtures,
  multiUnitFinishMappingKey,
  normalizeMultiUnitCode,
  type MultiUnitAssemblyType,
  type MultiUnitBathroomFixtureLine,
  type MultiUnitBatchInput,
  type MultiUnitFinishType,
  type MultiUnitPlanInput,
  type MultiUnitPlanTakeoff,
  type MultiUnitProductRef,
  type MultiUnitProjectFinish,
  type MultiUnitRollup,
} from "../../shared/multiUnitBuilder";
import {
  createCabinetResolver,
  type CabinetResolver,
} from "../../scripts/lib/cabinetResolver.mjs";
import { sendEmail, type EmailAttachment } from "../email";

export type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export function isAdminUser(user: { role?: string | null } | null | undefined): boolean {
  return user?.role === "admin";
}

export async function requireDb(): Promise<Database> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
  return db;
}

export async function loadVisibleProject(
  db: Database,
  projectId: number,
  user: { id: number; role?: string | null },
): Promise<MultiUnitProject> {
  const [project] = await db.select().from(multiUnitProjects).where(eq(multiUnitProjects.id, projectId)).limit(1);
  if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Multi-Unit Builder project not found." });
  if (project.userId !== user.id && !isAdminUser(user)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This project belongs to another builder." });
  }
  return project;
}

export function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return {};
}

function numberOrZero(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function readTakeoff(value: unknown): MultiUnitPlanTakeoff {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : parseJsonObject(value);
  return {
    countertopSqFt: numberOrZero(source.countertopSqFt),
    countertopSlabs: numberOrZero(source.countertopSlabs),
    countertopLinearFeet: numberOrZero(source.countertopLinearFeet),
    backsplashSqFt: numberOrZero(source.backsplashSqFt),
    sinkCount: numberOrZero(source.sinkCount),
    faucetCount: numberOrZero(source.faucetCount),
    flooringSqFt: numberOrZero(source.flooringSqFt),
    hardwareKnobs: numberOrZero(source.hardwareKnobs),
    hardwarePulls: numberOrZero(source.hardwarePulls),
    hardwareCupPulls: numberOrZero(source.hardwareCupPulls),
  };
}

export function productRef(
  id: string | null | undefined,
  name: string | null | undefined,
  code?: string | null,
): MultiUnitProductRef | null {
  if (!id || !id.trim()) return null;
  return {
    id: id.trim(),
    name: (name ?? "").trim() || id.trim(),
    code: code?.trim() || null,
  };
}

export interface ProjectProducts {
  countertop: MultiUnitProductRef | null;
  backsplash: MultiUnitProductRef | null;
  sink: MultiUnitProductRef | null;
  faucet: MultiUnitProductRef | null;
  flooring: MultiUnitProductRef | null;
  hardwarePull: MultiUnitProductRef | null;
  hardwareKnob: MultiUnitProductRef | null;
}

export function projectProducts(project: MultiUnitProject): ProjectProducts {
  return {
    countertop: productRef(project.countertopProductId, project.countertopProductName, project.countertopProductCode),
    backsplash: productRef(project.backsplashProductId, project.backsplashProductName, project.backsplashProductCode),
    sink: productRef(project.sinkProductId, project.sinkProductName, project.sinkProductCode),
    faucet: productRef(project.faucetProductId, project.faucetProductName, project.faucetProductCode),
    flooring: productRef(project.flooringProductId, project.flooringProductName, project.flooringProductCode),
    hardwarePull: productRef(project.hardwarePullId, project.hardwarePullName, project.hardwarePullSku),
    hardwareKnob: productRef(project.hardwareKnobId, project.hardwareKnobName, project.hardwareKnobSku),
  };
}

export interface CabinetLookup {
  resolver: CabinetResolver;
  cabinetIdToMaster: Map<number, string>;
  cabinetCount: number;
}

let lookupCache: { at: number; lookup: CabinetLookup } | null = null;
const LOOKUP_TTL_MS = 30_000;

/**
 * Resolve every cabinet spelling through the one resolver from
 * scripts/lib/cabinetResolver.mjs. The catalog and alias tables are read live
 * (short cache), so a newly approved alias is used without a code change.
 */
export async function loadCabinetLookup(db: Database): Promise<CabinetLookup> {
  if (lookupCache && Date.now() - lookupCache.at < LOOKUP_TTL_MS) return lookupCache.lookup;
  const [cabinetRows, aliasRows, masterAliasRows, equivalenceRows] = await Promise.all([
    db.select({
      id: cabinets.id,
      masterCode: cabinets.masterCode,
      description: cabinets.description,
      category: cabinets.category,
    }).from(cabinets),
    db.select({ cabinetId: cabinetAliases.cabinetId, alias: cabinetAliases.alias }).from(cabinetAliases),
    db.select({
      aliasCode: skuMasterAliases.aliasCode,
      masterCode: skuMasterAliases.masterCode,
      conflictStatus: skuMasterAliases.conflictStatus,
    }).from(skuMasterAliases),
    db.select({
      codeA: cabinetCodeEquivalences.codeA,
      codeB: cabinetCodeEquivalences.codeB,
      isActive: cabinetCodeEquivalences.isActive,
    }).from(cabinetCodeEquivalences),
  ]);
  const resolver = createCabinetResolver({
    cabinets: cabinetRows,
    cabinetAliases: aliasRows,
    masterAliases: masterAliasRows,
    equivalences: equivalenceRows,
  });
  const cabinetIdToMaster = new Map<number, string>();
  for (const row of cabinetRows) cabinetIdToMaster.set(row.id, row.masterCode);
  const lookup: CabinetLookup = { resolver, cabinetIdToMaster, cabinetCount: cabinetRows.length };
  lookupCache = { at: Date.now(), lookup };
  return lookup;
}

export interface ExtractedPlanItem {
  masterCode: string;
  codeKey: string;
  description: string | null;
  quantity: number;
}

/**
 * Build per-floor-plan cabinet quantities. Every placed box is one cabinet.
 * Appliances and unbilled synthetic entries are excluded; accessories ordered
 * with the plan are included. Codes are canonicalised before they reach the
 * items table, so W-1530 and W-15-30 become one line.
 */
export function extractPlanCabinetItems(
  snapshot: unknown,
  lookup: CabinetLookup,
): ExtractedPlanItem[] {
  const source = parseJsonObject(snapshot);
  const placed = Array.isArray(source.placedCabinets) ? source.placedCabinets as Array<Record<string, unknown>> : [];
  const byKey = new Map<string, ExtractedPlanItem>();
  const add = (rawCode: string, rawDescription: string | null | undefined, quantity: number) => {
    const code = String(rawCode ?? "").trim();
    if (!code || quantity <= 0) return;
    const resolved = lookup.resolver.resolve(code);
    const masterCode = resolved?.masterCode ?? code;
    const codeKey = normalizeMultiUnitCode(masterCode);
    if (!codeKey) return;
    const existing = byKey.get(codeKey);
    if (existing) {
      existing.quantity += quantity;
      if (!existing.description && (resolved?.description || rawDescription)) {
        existing.description = resolved?.description ?? rawDescription ?? null;
      }
    } else {
      byKey.set(codeKey, {
        masterCode,
        codeKey,
        description: resolved?.description ?? rawDescription ?? null,
        quantity,
      });
    }
  };

  for (const item of placed) {
    if (!item || typeof item !== "object") continue;
    if (item.placement === "appliance") continue;
    if (item.fillerBillingRole === "secondary") continue;
    const cabinetId = Number(item.cabinetId);
    if (cabinetId === 0) continue;
    const rawCode = String(item.masterCode ?? "").trim()
      || lookup.cabinetIdToMaster.get(cabinetId)
      || "";
    add(rawCode, typeof item.description === "string" ? item.description : null, 1);
  }

  const trim = parseJsonObject(source.trimSettings);
  const accessories = Array.isArray(trim.orderedAccessories) ? trim.orderedAccessories as Array<Record<string, unknown>> : [];
  for (const accessory of accessories) {
    const quantity = Math.floor(Number(accessory.qty) || 0);
    add(
      String(accessory.masterCode ?? ""),
      typeof accessory.name === "string" ? accessory.name : null,
      quantity,
    );
  }

  return Array.from(byKey.values()).sort((a, b) => a.codeKey.localeCompare(b.codeKey));
}

const BATHROOM_FIXTURE_PREFIX_KINDS = [
  ["pelican-toilet-", "toilet"],
  ["pelican-bidet-", "bidet"],
  ["pelican-tub-filler-", "tub-filler"],
  ["pelican-tub-door-", "tub-door"],
  ["pelican-tub-", "bathtub"],
  ["pelican-shower-door-", "shower-door"],
  ["pelican-shower-wall-", "shower-surround"],
  ["pelican-shower-surround-", "shower-surround"],
  ["pelican-shower-pan-", "shower-pan"],
  ["pelican-shower-system-", "shower-system"],
  ["pelican-shower-niche-", "shower-niche"],
  ["pelican-soap-tray-", "soap-tray"],
] as const;

function bathroomFixtureKind(item: Record<string, unknown>): string {
  const defId = String(item.defId ?? "").trim();
  for (const [prefix, kind] of BATHROOM_FIXTURE_PREFIX_KINDS) {
    if (defId.startsWith(prefix)) return kind;
  }
  const step = String(item.showerStepId ?? "").trim();
  if (step === "door") return "shower-door";
  if (step === "surround") return "shower-surround";
  if (step === "pan") return "shower-pan";
  if (step === "niche") return "shower-niche";
  if (step === "heads") return "shower-system";
  return "other";
}

/**
 * Count purchasable Pelican bathroom fixtures placed in a saved Designer room.
 * The existing Bathroom Designer stores them in persistedEntities.furniture.
 * Only product identity and quantity are read; design prices never enter the
 * Multi-Unit roll-up.
 */
export function extractPlanBathroomFixtures(snapshot: unknown): MultiUnitBathroomFixtureLine[] {
  const source = parseJsonObject(snapshot);
  const roomData = parseJsonObject(source.roomData);
  const persisted = parseJsonObject(roomData.persistedEntities);
  const furniture = Array.isArray(persisted.furniture)
    ? persisted.furniture as Array<Record<string, unknown>>
    : Array.isArray(roomData.furniture)
      ? roomData.furniture as Array<Record<string, unknown>>
      : Array.isArray(source.furniture)
        ? source.furniture as Array<Record<string, unknown>>
        : [];
  const lines: MultiUnitBathroomFixtureLine[] = [];
  for (const item of furniture) {
    if (!item || typeof item !== "object") continue;
    if (String(item.defId ?? "").startsWith("bathroom-zone-")) continue;
    const code = String(item.pelicanCode ?? "").trim();
    if (!code) continue;
    const productId = Math.trunc(Number(item.pelicanProductId));
    const id = Number.isFinite(productId) && productId > 0 ? String(productId) : code;
    lines.push({
      product: {
        id,
        name: String(item.pelicanProductName ?? "").trim() || code,
        code,
        category: typeof item.pelicanCategory === "string" ? item.pelicanCategory : null,
        subCategory: null,
        size: null,
      },
      kind: bathroomFixtureKind(item),
      quantity: 1,
    });
  }
  return mergeMultiUnitBathroomFixtures(lines);
}

export interface LoadedGraph {
  plans: MultiUnitFloorPlan[];
  roomsByPlan: Map<number, MultiUnitFloorPlanRoom[]>;
  itemsByRoom: Map<number, MultiUnitRoomItem[]>;
  bathroomFixturesByRoom: Map<number, MultiUnitBathroomFixtureLine[]>;
  batches: MultiUnitFinishBatch[];
  allocationsByBatch: Map<number, Array<{ floorPlanId: number; units: number }>>;
  doorStyleNames: Map<number, string>;
  resolver: CabinetResolver;
  rollup: MultiUnitRollup;
}

function doorStyleName(row: { ourName?: string | null; aliasName?: string | null; styleCode?: string | null; doorStyle?: string | null } | undefined): string | null {
  if (!row) return null;
  return row.ourName?.trim() || row.aliasName?.trim() || row.styleCode?.trim() || row.doorStyle?.trim() || null;
}

export function projectFinish(project: MultiUnitProject, styleName: string | null): MultiUnitProjectFinish {
  return {
    finishType: project.finishType as MultiUnitFinishType,
    finishCode: project.finishColorCode ?? null,
    finishName: project.finishColorName ?? null,
    finishHex: project.finishColorHex ?? null,
    doorStyleId: project.doorStyleId ?? null,
    doorStyleName: styleName,
    woodSpecies: project.woodSpecies ?? null,
  };
}

export function allocationError(
  plans: Array<{ id: number; name: string; unitCount: number }>,
  batches: Array<{ id?: number | null; name: string; allocations: Array<{ floorPlanId: number; units: number }> }>,
): string | null {
  const planById = new Map(plans.map((plan) => [plan.id, plan]));
  const used = new Map<number, number>();
  for (const batch of batches) {
    for (const allocation of batch.allocations ?? []) {
      const plan = planById.get(allocation.floorPlanId);
      if (!plan) return `"${batch.name}" refers to a floor plan that no longer exists.`;
      if (!Number.isInteger(allocation.units) || allocation.units < 0) return `"${batch.name}" has an invalid unit allocation.`;
      const next = (used.get(plan.id) ?? 0) + allocation.units;
      if (next > plan.unitCount) {
        return `Finish batches assign ${next} units to "${plan.name}", but that floor plan has only ${plan.unitCount} units.`;
      }
      used.set(plan.id, next);
    }
  }
  return null;
}

/**
 * Load the project graph and compute its roll-up. All cabinet math goes through
 * shared/multiUnitBuilder.ts; this function only supplies DB rows.
 */
export async function loadProjectGraph(db: Database, project: MultiUnitProject): Promise<LoadedGraph> {
  const [plans, batches, lookup] = await Promise.all([
    db.select().from(multiUnitFloorPlans)
      .where(eq(multiUnitFloorPlans.projectId, project.id))
      .orderBy(asc(multiUnitFloorPlans.sortOrder), asc(multiUnitFloorPlans.id)),
    db.select().from(multiUnitFinishBatches)
      .where(eq(multiUnitFinishBatches.projectId, project.id))
      .orderBy(asc(multiUnitFinishBatches.sortOrder), asc(multiUnitFinishBatches.id)),
    loadCabinetLookup(db),
  ]);
  const planIds = plans.map((plan) => plan.id);
  const batchIds = batches.map((batch) => batch.id);
  const rooms = planIds.length
    ? await db.select().from(multiUnitFloorPlanRooms)
      .where(inArray(multiUnitFloorPlanRooms.floorPlanId, planIds))
      .orderBy(asc(multiUnitFloorPlanRooms.sortOrder), asc(multiUnitFloorPlanRooms.id))
    : [];
  const roomIds = rooms.map((room) => room.id);
  const [items, allocations] = await Promise.all([
    roomIds.length
      ? db.select().from(multiUnitRoomItems).where(inArray(multiUnitRoomItems.roomId, roomIds))
      : Promise.resolve([] as MultiUnitRoomItem[]),
    batchIds.length
      ? db.select().from(multiUnitBatchAllocations).where(inArray(multiUnitBatchAllocations.batchId, batchIds))
      : Promise.resolve([] as Array<typeof multiUnitBatchAllocations.$inferSelect>),
  ]);
  const roomsByPlan = new Map<number, MultiUnitFloorPlanRoom[]>();
  const bathroomFixturesByRoom = new Map<number, MultiUnitBathroomFixtureLine[]>();
  for (const room of rooms) {
    const list = roomsByPlan.get(room.floorPlanId) ?? [];
    list.push(room);
    roomsByPlan.set(room.floorPlanId, list);
    if (!room.designSavedAt) continue;
    const fixtures = extractPlanBathroomFixtures(room.designSnapshot);
    if (fixtures.length > 0) bathroomFixturesByRoom.set(room.id, fixtures);
  }
  const itemsByRoom = new Map<number, MultiUnitRoomItem[]>();
  for (const item of items) {
    const list = itemsByRoom.get(item.roomId) ?? [];
    list.push(item);
    itemsByRoom.set(item.roomId, list);
  }
  const allocationsByBatch = new Map<number, Array<{ floorPlanId: number; units: number }>>();
  for (const allocation of allocations) {
    const list = allocationsByBatch.get(allocation.batchId) ?? [];
    list.push({ floorPlanId: allocation.floorPlanId, units: allocation.units });
    allocationsByBatch.set(allocation.batchId, list);
  }

  const styleIds = Array.from(new Set([
    project.doorStyleId,
    ...batches.map((batch) => batch.doorStyleId),
  ].filter((id): id is number => typeof id === "number" && id > 0)));
  const styleRows = styleIds.length
    ? await db.select({
      id: doorStyles.id,
      ourName: doorStyles.ourName,
      aliasName: doorStyles.aliasName,
      styleCode: doorStyles.styleCode,
      doorStyle: doorStyles.doorStyle,
    }).from(doorStyles).where(inArray(doorStyles.id, styleIds))
    : [];
  const doorStyleNames = new Map<number, string>();
  for (const row of styleRows) {
    const name = doorStyleName(row);
    if (name) doorStyleNames.set(row.id, name);
  }

  const planInputs: MultiUnitPlanInput[] = plans.map((plan) => {
    const planRooms = roomsByPlan.get(plan.id) ?? [];
    const planBathroomFixtures = mergeMultiUnitBathroomFixtures(
      planRooms.flatMap((room) => bathroomFixturesByRoom.get(room.id) ?? []),
    );
    const itemsByCode = new Map<string, { masterCode: string; description: string | null; quantity: number }>();
    const takeoff: MultiUnitPlanTakeoff = {};
    for (const room of planRooms) {
      for (const item of itemsByRoom.get(room.id) ?? []) {
        const key = normalizeMultiUnitCode(item.masterCode);
        if (!key) continue;
        const line = itemsByCode.get(key);
        if (line) line.quantity += item.quantity;
        else {
          itemsByCode.set(key, {
            masterCode: item.masterCode,
            description: item.description,
            quantity: item.quantity,
          });
        }
      }
      const roomTakeoff = readTakeoff(room.takeoff);
      takeoff.countertopSqFt = (takeoff.countertopSqFt ?? 0) + (roomTakeoff.countertopSqFt ?? 0);
      takeoff.countertopSlabs = (takeoff.countertopSlabs ?? 0) + (roomTakeoff.countertopSlabs ?? 0);
      takeoff.countertopLinearFeet = (takeoff.countertopLinearFeet ?? 0) + (roomTakeoff.countertopLinearFeet ?? 0);
      takeoff.backsplashSqFt = (takeoff.backsplashSqFt ?? 0) + (roomTakeoff.backsplashSqFt ?? 0);
      takeoff.sinkCount = (takeoff.sinkCount ?? 0) + (roomTakeoff.sinkCount ?? 0);
      takeoff.faucetCount = (takeoff.faucetCount ?? 0) + (roomTakeoff.faucetCount ?? 0);
      takeoff.flooringSqFt = (takeoff.flooringSqFt ?? 0) + (roomTakeoff.flooringSqFt ?? 0);
      takeoff.hardwareKnobs = (takeoff.hardwareKnobs ?? 0) + (roomTakeoff.hardwareKnobs ?? 0);
      takeoff.hardwarePulls = (takeoff.hardwarePulls ?? 0) + (roomTakeoff.hardwarePulls ?? 0);
      takeoff.hardwareCupPulls = (takeoff.hardwareCupPulls ?? 0) + (roomTakeoff.hardwareCupPulls ?? 0);
    }
    return {
      id: plan.id,
      name: plan.name,
      roomType: plan.roomType,
      unitCount: plan.unitCount,
      items: Array.from(itemsByCode.values()),
      takeoff,
      bathroomFixtures: planBathroomFixtures,
    };
  });
  const batchInputs: MultiUnitBatchInput[] = batches.map((batch) => ({
    id: batch.id,
    name: batch.name,
    finishColorCode: batch.finishColorCode,
    finishName: batch.finishName,
    finishHex: batch.finishHex,
    doorStyleId: batch.doorStyleId,
    doorStyleName: batch.doorStyleId != null ? doorStyleNames.get(batch.doorStyleId) ?? null : null,
    countertopProduct: productRef(batch.countertopProductId, batch.countertopProductName, batch.countertopProductCode),
    allocations: allocationsByBatch.get(batch.id) ?? [],
  }));
  const products = projectProducts(project);

  let containerPartner: MultiUnitPartner | null = null;
  if (project.awardedFactoryPartnerId) {
    const [partner] = await db.select().from(multiUnitPartners)
      .where(eq(multiUnitPartners.id, project.awardedFactoryPartnerId)).limit(1);
    containerPartner = partner ?? null;
  }

  const rollup = computeMultiUnitRollup({
    project: {
      totalUnitCount: project.totalUnitCount,
      finish: projectFinish(project, project.doorStyleId != null ? doorStyleNames.get(project.doorStyleId) ?? null : null),
      assembly: project.cabinetAssembly as MultiUnitAssemblyType,
      countertopProduct: products.countertop,
      hardwarePull: products.hardwarePull,
      hardwareKnob: products.hardwareKnob,
      container: {
        flatPackCabinetsPerContainer: containerPartner?.flatPackCabinetsPerContainer ?? 700,
        assembledCabinetsPerContainer: containerPartner?.assembledCabinetsPerContainer ?? null,
        minimumContainers: containerPartner?.minimumContainerLoads ?? 1,
      },
    },
    plans: planInputs,
    batches: batchInputs,
    resolveCode: lookup.resolver.resolveCode,
  });

  return {
    plans,
    roomsByPlan,
    itemsByRoom,
    bathroomFixturesByRoom,
    batches,
    allocationsByBatch,
    doorStyleNames,
    resolver: lookup.resolver,
    rollup,
  };
}

export async function ensureProjectCrmDeal(
  db: Database,
  input: {
    project: MultiUnitProject;
    user: { id: number; name?: string | null; email?: string | null; companyName?: string | null };
  },
): Promise<number | null> {
  if (input.project.crmDealId) return input.project.crmDealId;
  try {
    const title = `Multi-Unit Builder — ${input.project.name}`.slice(0, 256);
    const result = await db.insert(crmDeals).values({
      title,
      source: "manual",
      stage: "new",
      ownerUserId: input.user.id,
      contactName: input.user.name ?? null,
      contactEmail: input.user.email ?? null,
      company: input.user.companyName ?? null,
      location: input.project.location ?? null,
      notes: `Multi-Unit Builder project #${input.project.id}. ${input.project.totalUnitCount} units, ${input.project.projectType}. Prices are not shown to the builder. Commission is an internal per-partner setting.`,
    });
    const dealId = (result as unknown as [{ insertId: number }])[0].insertId;
    await db.update(multiUnitProjects).set({ crmDealId: dealId }).where(eq(multiUnitProjects.id, input.project.id));
    return dealId;
  } catch (error) {
    console.warn("[MultiUnitBuilder] CRM deal create skipped", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function addCrmActivity(
  db: Database,
  dealId: number | null | undefined,
  userId: number | null | undefined,
  body: string,
): Promise<number | null> {
  if (!dealId) return null;
  try {
    const result = await db.insert(crmActivities).values({
      dealId,
      authorUserId: userId ?? null,
      kind: "note",
      body: body.slice(0, 5000),
    });
    return (result as unknown as [{ insertId: number }])[0].insertId;
  } catch (error) {
    console.warn("[MultiUnitBuilder] CRM activity skipped", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function linkDesignToProjectDeal(
  db: Database,
  dealId: number | null | undefined,
  designId: number,
  designName: string,
  userId: number,
): Promise<void> {
  if (!dealId) return;
  try {
    const [existing] = await db.select({ id: crmDealDesigns.id }).from(crmDealDesigns)
      .where(and(eq(crmDealDesigns.dealId, dealId), eq(crmDealDesigns.designId, designId)))
      .limit(1);
    if (!existing) {
      await db.insert(crmDealDesigns).values({
        dealId,
        designId,
        designName: designName.slice(0, 256),
        linkedByUserId: userId,
      });
    }
  } catch (error) {
    console.warn("[MultiUnitBuilder] Saved-design CRM link skipped", error instanceof Error ? error.message : error);
  }
}

export interface EmailAttempt {
  status: "sent" | "no_email" | "not_configured" | "failed";
  error: string | null;
}

export async function sendPartnerEmail(input: {
  to: string | null | undefined;
  subject: string;
  text: string;
  attachments?: EmailAttachment[];
}): Promise<EmailAttempt> {
  const to = input.to?.trim();
  if (!to) return { status: "no_email", error: null };
  try {
    const result = await sendEmail({
      to,
      subject: input.subject,
      text: input.text,
      attachments: input.attachments,
    });
    if (result.success) return { status: "sent", error: null };
    return {
      status: result.notConfigured ? "not_configured" : "failed",
      error: result.error?.slice(0, 500) ?? null,
    };
  } catch (error) {
    return {
      status: "failed",
      error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
    };
  }
}

export interface FactoryMappingBundle {
  factory: {
    name: string;
    skuByCodeKey: Record<string, string>;
    finishByKey: Record<string, string>;
    doorStyleByKey: Record<string, string>;
  };
}

/**
 * Load one factory's SKU, finish and door-style mappings. Only approved finish
 * and door-style matches are sent; SKU aliases are active mappings. Finish
 * matches may be generic (doorStyleId null) or door-style specific; the CSV
 * prefers the specific one.
 */
export async function loadFactoryMappingBundle(
  db: Database,
  partnerId: number,
  resolver: CabinetResolver,
): Promise<FactoryMappingBundle> {
  const [partner] = await db.select().from(multiUnitPartners).where(eq(multiUnitPartners.id, partnerId)).limit(1);
  if (!partner) throw new TRPCError({ code: "NOT_FOUND", message: "Partner not found." });
  const [skuRows, finishRows, styleRows] = await Promise.all([
    db.select().from(multiUnitFactorySkuMap)
      .where(eq(multiUnitFactorySkuMap.partnerId, partnerId)),
    db.select().from(multiUnitFactoryFinishMap)
      .where(eq(multiUnitFactoryFinishMap.partnerId, partnerId)),
    db.select().from(multiUnitFactoryDoorStyleMap)
      .where(eq(multiUnitFactoryDoorStyleMap.partnerId, partnerId)),
  ]);
  const skuByCodeKey: Record<string, string> = {};
  for (const row of skuRows) {
    if (!row.isActive) continue;
    skuByCodeKey[normalizeMultiUnitCode(resolver.resolveCode(row.masterCode))] = row.factorySku;
  }
  const finishByKey: Record<string, string> = {};
  for (const row of finishRows) {
    if (row.approvalStatus !== "approved") continue;
    finishByKey[multiUnitFinishMappingKey(
      row.finishType as MultiUnitFinishType,
      row.finishColorCode,
      row.doorStyleId,
    )] = row.factoryFinishName;
  }
  const doorStyleByKey: Record<string, string> = {};
  for (const row of styleRows) {
    if (row.approvalStatus !== "approved") continue;
    doorStyleByKey[String(row.doorStyleId)] = row.factoryDoorStyleName;
  }
  return {
    factory: {
      name: partner.name,
      skuByCodeKey,
      finishByKey,
      doorStyleByKey,
    },
  };
}

export function countMissingFactoryMappings(rollup: MultiUnitRollup, bundle: FactoryMappingBundle) {
  let missingSkuCount = 0;
  let missingFinishCount = 0;
  let missingDoorStyleCount = 0;
  for (const batch of rollup.batches) {
    if (batch.totalUnits <= 0 || batch.lines.length === 0) continue;
    const specific = multiUnitFinishMappingKey(batch.finishType, batch.finishCode, batch.doorStyleId);
    const generic = `${batch.finishType}|${normalizeMultiUnitCode(batch.finishCode)}|`;
    if (!bundle.factory.finishByKey[specific] && !bundle.factory.finishByKey[generic]) {
      missingFinishCount += batch.lines.length;
    }
    if (batch.doorStyleId != null && !bundle.factory.doorStyleByKey[String(batch.doorStyleId)]) {
      missingDoorStyleCount += batch.lines.length;
    }
    for (const line of batch.lines) {
      if (!bundle.factory.skuByCodeKey[line.codeKey]) missingSkuCount += 1;
    }
  }
  return { missingSkuCount, missingFinishCount, missingDoorStyleCount };
}

export function factoryBuildListCsv(
  project: MultiUnitProject,
  rollup: MultiUnitRollup,
  bundle: FactoryMappingBundle,
): string {
  return buildMultiUnitBuildListCsv(rollup, {
    projectName: project.name,
    location: project.location,
    projectType: project.projectType,
    factory: bundle.factory,
  });
}

export function masterBuildListCsv(project: MultiUnitProject, rollup: MultiUnitRollup): string {
  return buildMultiUnitBuildListCsv(rollup, {
    projectName: project.name,
    location: project.location,
    projectType: project.projectType,
    factory: null,
  });
}
