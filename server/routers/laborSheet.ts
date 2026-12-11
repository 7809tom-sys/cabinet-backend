/**
 * The contractor's labor sheet on a saved design (docs/sql/0317).
 *
 * Who gets what (decided on the server, before any sheet is created):
 *  - the sheet's contractor: the full sheet, and the only one who may edit it;
 *  - admin: the full sheet, read-only;
 *  - the affiliate of the design's store (CRM access): dollar totals only;
 *  - anyone else, including the homeowner who saved the design: NOT_FOUND.
 *
 * The sheet's contractor, when first opened, is the person who saved the
 * design if they are a contractor account or the owner of the design's store
 * (an affiliate who installs). Otherwise it stays unowned (admin-only) until a
 * contractor is assigned on the CRM card.
 *
 * Every edit is a new database-dated entry; nothing is overwritten.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getDb } from "../db";
import { protectedProcedure, router } from "../_core/trpc";
import { dbLaborSheetStore, type LaborSheetStore, type SheetDesign, type SheetRecord, type SheetUser } from "../lib/laborSheetStore";
import {
  DRYWALL_ROW,
  LABOR_SHEET_FIELDS,
  LABOR_SHEET_ROWS,
  computeLaborSheet,
  currentLaborSheetValues,
  editableFields,
  isLaborSheetRowKey,
  normalizeLaborSheetValue,
  type LaborSheetField,
  type LaborSheetSource,
} from "../../shared/laborSheet";

const NOT_FOUND = () => new TRPCError({ code: "NOT_FOUND", message: "Labor sheet not found." });

export const MIN_SHEET_SQFT = 1;
export const MAX_SHEET_SQFT = 200;

async function storeFor(): Promise<LaborSheetStore> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available." });
  return dbLaborSheetStore(db);
}

/** Who the sheet belongs to when it is first opened. */
export async function initialSheetContractor(store: LaborSheetStore, design: SheetDesign): Promise<number | null> {
  if (design.userId == null) return null;
  const saver = await store.loadUser(design.userId);
  if (!saver) return null;
  if (saver.role === "contractor") return saver.id;
  if (design.affiliateId != null && (await store.ownedAffiliateIds(saver.id)).includes(design.affiliateId)) return saver.id;
  return null;
}

type Opened =
  | { available: false }
  | { available: true; access: "full" | "totals"; canEdit: boolean; design: SheetDesign; sheet: SheetRecord };

export async function openLaborSheet(store: LaborSheetStore, user: SheetUser, designId: number): Promise<Opened> {
  if (!(await store.tablesAvailable())) return { available: false };
  const design = await store.loadDesign(designId);
  if (!design) throw NOT_FOUND();

  const existing = await store.findSheet(designId);
  const contractorUserId = existing ? existing.contractorUserId : await initialSheetContractor(store, design);

  let access: "full" | "totals" | null = null;
  if (user.role === "admin") access = "full";
  else if (contractorUserId != null && contractorUserId === user.id) access = "full";
  else if (design.affiliateId != null && (await store.crmAffiliateIds(user)).includes(design.affiliateId)) access = "totals";
  if (!access) throw NOT_FOUND();

  let sheet = existing;
  if (!sheet) {
    sheet = await store.createSheet({ designId, affiliateId: design.affiliateId, contractorUserId });
    // A new sheet with a known contractor starts from his saved unit rates.
    if (sheet.contractorUserId != null && (await store.listEntries(sheet.id)).length === 0) {
      const rates = await store.savedRates(sheet.contractorUserId, design.affiliateId);
      const seed: Parameters<LaborSheetStore["insertEntries"]>[1] = [];
      for (const rate of rates) {
        if (!isLaborSheetRowKey(rate.description)) continue;
        const allowed = editableFields(rate.description);
        for (const field of ["materialUnitCost", "laborUnitCost"] as const) {
          const value = normalizeLaborSheetValue(field, rate[field]);
          if (value && allowed.includes(field)) seed.push({ rowKey: rate.description, field, value, source: "saved_rate", enteredByUserId: sheet.contractorUserId });
        }
      }
      await store.insertEntries(sheet.id, seed);
    }
  }
  const canEdit = sheet.contractorUserId != null && sheet.contractorUserId === user.id;
  return { available: true, access, canEdit, design, sheet };
}

async function sheetView(store: LaborSheetStore, opened: Extract<Opened, { available: true }>) {
  const sheetSqFt = await store.sheetSize(opened.sheet.contractorUserId);
  const computed = computeLaborSheet(currentLaborSheetValues(await store.listEntries(opened.sheet.id)), sheetSqFt);
  if (opened.access === "totals") {
    return { available: true as const, access: "totals" as const, totals: computed.totals };
  }
  return {
    available: true as const,
    access: "full" as const,
    canEdit: opened.canEdit,
    designId: opened.design.id,
    contractorUserId: opened.sheet.contractorUserId,
    sheetSqFt,
    rows: computed.rows,
    totals: computed.totals,
    editableFields: Object.fromEntries(LABOR_SHEET_ROWS.map((rowKey) => [rowKey, editableFields(rowKey)])),
    suggestions: { drywallSqFt: opened.sheet.planBacksplashSqFt },
  };
}

const designInput = z.object({ designId: z.number().int().positive() });

export const laborSheetRouter = router({
  get: protectedProcedure.input(designInput).query(async ({ ctx, input }) => {
    const store = await storeFor();
    const opened = await openLaborSheet(store, ctx.user, input.designId);
    if (!opened.available) return { available: false as const };
    return sheetView(store, opened);
  }),

  history: protectedProcedure
    .input(designInput.extend({ rowKey: z.string().max(64).optional() }))
    .query(async ({ ctx, input }) => {
      const store = await storeFor();
      const opened = await openLaborSheet(store, ctx.user, input.designId);
      if (!opened.available) return [];
      if (opened.access !== "full") throw NOT_FOUND();
      const entries = await store.listEntries(opened.sheet.id);
      return entries
        .filter((entry) => input.rowKey == null || entry.rowKey === input.rowKey)
        .map(({ rowKey, field, value, source, enteredByUserId, enteredAt }) => ({ rowKey, field, value, source, enteredByUserId, enteredAt }))
        .reverse();
    }),

  setValues: protectedProcedure
    .input(designInput.extend({
      changes: z.array(z.object({
        rowKey: z.string().max(64),
        field: z.enum(LABOR_SHEET_FIELDS),
        value: z.number(),
        source: z.enum(["typed", "plan_suggestion"]).default("typed"),
      })).min(1).max(150),
    }))
    .mutation(async ({ ctx, input }) => {
      const store = await storeFor();
      const opened = await openLaborSheet(store, ctx.user, input.designId);
      if (!opened.available) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The labor sheet is not available yet." });
      if (!opened.canEdit) throw opened.access === "full"
        ? new TRPCError({ code: "FORBIDDEN", message: "Only the sheet's contractor can change these values." })
        : NOT_FOUND();
      const rows: Array<{ rowKey: string; field: LaborSheetField; value: number; source: LaborSheetSource; enteredByUserId: number }> = [];
      for (const change of input.changes) {
        if (!isLaborSheetRowKey(change.rowKey)) throw new TRPCError({ code: "BAD_REQUEST", message: `Unknown sheet row: ${change.rowKey}` });
        if (!editableFields(change.rowKey).includes(change.field)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `${change.rowKey}: ${change.field} cannot be entered on this row.` });
        }
        const value = normalizeLaborSheetValue(change.field, change.value);
        if (value == null) throw new TRPCError({ code: "BAD_REQUEST", message: `${change.rowKey}: enter a number of 0 or more.` });
        // "plan_suggestion" is recorded only when it really is the stored suggestion.
        const suggestion = opened.sheet.planBacksplashSqFt;
        const source: LaborSheetSource = change.source === "plan_suggestion" && change.rowKey === DRYWALL_ROW && change.field === "areaSqFt" && suggestion != null && value === suggestion
          ? "plan_suggestion"
          : "typed";
        rows.push({ rowKey: change.rowKey, field: change.field, value, source, enteredByUserId: ctx.user.id });
      }
      await store.insertEntries(opened.sheet.id, rows);
      return sheetView(store, opened);
    }),

  mySettings: protectedProcedure.query(async ({ ctx }) => {
    const store = await storeFor();
    if (!(await store.tablesAvailable())) return { available: false as const };
    return { available: true as const, drywallSheetSqFt: await store.sheetSize(ctx.user.id) };
  }),

  saveMySettings: protectedProcedure
    .input(z.object({ drywallSheetSqFt: z.number().min(MIN_SHEET_SQFT).max(MAX_SHEET_SQFT) }))
    .mutation(async ({ ctx, input }) => {
      const store = await storeFor();
      if (!(await store.tablesAvailable())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Labor settings are not available yet." });
      const isInstaller = ctx.user.role === "contractor" || ctx.user.role === "admin" || (await store.ownedAffiliateIds(ctx.user.id)).length > 0;
      if (!isInstaller) throw new TRPCError({ code: "FORBIDDEN", message: "Labor settings are for contractors." });
      const size = Math.round(input.drywallSheetSqFt * 100) / 100;
      await store.saveSheetSize(ctx.user.id, size);
      return { drywallSheetSqFt: size };
    }),
});
