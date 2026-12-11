/**
 * Database access for design labor sheets (docs/sql/0317). Kept in one module
 * so the router's access rules can be tested against an in-memory store.
 *
 * Until 0317 has been run the tables do not exist: laborSheetTablesAvailable
 * answers false (rechecked every minute, cached once true) and nothing here
 * is called. A missing table never throws into a design save.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import {
  affiliates,
  contractorKitchenCostDefaults,
  contractorLaborSettings,
  designLaborSheetEntries,
  designLaborSheets,
  kitchenDesigns,
  users,
} from "../../drizzle/schema";
import { getDb } from "../db";
import { listAccessibleAffiliateIds } from "./affiliateSiteScope";
import { DEFAULT_DRYWALL_SHEET_SQFT, type LaborSheetField, type LaborSheetSource } from "../../shared/laborSheet";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export const LABOR_SHEET_TABLES = [
  "design_labor_sheets",
  "design_labor_sheet_entries",
  "design_labor_sheet_approvals",
  "design_labor_sheet_estimates",
  "crm_deal_contractor_assignments",
  "contractor_labor_settings",
] as const;
export const MISSING_LABOR_TABLES_RECHECK_MS = 60_000;

let tablesCache: { available: boolean; checkedAt: number } | null = null;
export function resetLaborSheetTablesCache(): void {
  tablesCache = null;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result) && Array.isArray(result[0])) return result[0] as Array<Record<string, unknown>>;
  if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  return [];
}

export async function laborSheetTablesAvailable(db: Db, now: number = Date.now()): Promise<boolean> {
  if (tablesCache?.available) return true;
  if (tablesCache && now - tablesCache.checkedAt < MISSING_LABOR_TABLES_RECHECK_MS) return false;
  let available = false;
  try {
    const result = await db.execute(sql`
      SELECT COUNT(*) AS tableCount FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_name IN (${sql.join(LABOR_SHEET_TABLES.map((name) => sql`${name}`), sql`, `)})
    `);
    available = Number(rowsOf(result)[0]?.tableCount ?? 0) >= LABOR_SHEET_TABLES.length;
  } catch (error) {
    console.warn("[labor sheet] table probe failed; treating tables as missing", error);
  }
  tablesCache = { available, checkedAt: now };
  return available;
}

export type SheetDesign = { id: number; userId: number | null; affiliateId: number | null };
export type SheetRecord = { id: number; designId: number; affiliateId: number | null; contractorUserId: number | null; planBacksplashSqFt: number | null };
export type SheetEntry = { id: number; rowKey: string; field: string; value: number; source: string; enteredByUserId: number; enteredAt: Date };
export type SheetUser = { id: number; role: string; email?: string | null };

export type LaborSheetStore = {
  tablesAvailable(): Promise<boolean>;
  loadDesign(designId: number): Promise<SheetDesign | null>;
  loadUser(userId: number): Promise<SheetUser | null>;
  /** Stores this login can see the CRM of (owner or active team member with CRM access). */
  crmAffiliateIds(user: SheetUser): Promise<number[]>;
  /** Stores whose OWNER account is this user. */
  ownedAffiliateIds(userId: number): Promise<number[]>;
  findSheet(designId: number): Promise<SheetRecord | null>;
  /** Insert if absent (unique designId); returns the stored sheet either way. */
  createSheet(sheet: Omit<SheetRecord, "id" | "planBacksplashSqFt">): Promise<SheetRecord>;
  listEntries(sheetId: number): Promise<SheetEntry[]>;
  insertEntries(sheetId: number, rows: Array<{ rowKey: string; field: LaborSheetField; value: number; source: LaborSheetSource; enteredByUserId: number }>): Promise<void>;
  /** Saved unit-cost defaults for this contractor (contractor table) or store owner (store JSON). */
  savedRates(contractorUserId: number, affiliateId: number | null): Promise<Array<{ description: string; materialUnitCost: number; laborUnitCost: number }>>;
  sheetSize(contractorUserId: number | null): Promise<number>;
  saveSheetSize(contractorUserId: number, sqFt: number): Promise<void>;
};

const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

function parseRates(json: string | null | undefined): Array<{ description: string; materialUnitCost: number; laborUnitCost: number }> {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row) => row && typeof row.description === "string")
      .map((row) => ({ description: row.description, materialUnitCost: num(row.materialUnitCost), laborUnitCost: num(row.laborUnitCost) }));
  } catch {
    return [];
  }
}

export function dbLaborSheetStore(db: Db): LaborSheetStore {
  return {
    tablesAvailable: () => laborSheetTablesAvailable(db),
    async loadDesign(designId) {
      const [row] = await db.select({ id: kitchenDesigns.id, userId: kitchenDesigns.userId, affiliateId: kitchenDesigns.affiliateId })
        .from(kitchenDesigns).where(eq(kitchenDesigns.id, designId)).limit(1);
      return row ?? null;
    },
    async loadUser(userId) {
      const [row] = await db.select({ id: users.id, role: users.role, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
      return row ?? null;
    },
    crmAffiliateIds: (user) => listAccessibleAffiliateIds(db, user as never, { crm: true }),
    async ownedAffiliateIds(userId) {
      const rows = await db.select({ id: affiliates.id }).from(affiliates).where(eq(affiliates.userId, userId));
      return rows.map((row) => row.id);
    },
    async findSheet(designId) {
      const [row] = await db.select().from(designLaborSheets).where(eq(designLaborSheets.designId, designId)).limit(1);
      return row ? { id: row.id, designId: row.designId, affiliateId: row.affiliateId, contractorUserId: row.contractorUserId, planBacksplashSqFt: row.planBacksplashSqFt == null ? null : num(row.planBacksplashSqFt) } : null;
    },
    async createSheet(sheet) {
      try {
        await db.insert(designLaborSheets).values(sheet);
      } catch (error) {
        // Two first opens at once: the unique designId keeps one sheet.
        if (!/duplicate|1062/i.test(String((error as { message?: string })?.message ?? error))) throw error;
      }
      const stored = await this.findSheet(sheet.designId);
      if (!stored) throw new Error("Labor sheet could not be created.");
      return stored;
    },
    async listEntries(sheetId) {
      const rows = await db.select().from(designLaborSheetEntries).where(eq(designLaborSheetEntries.sheetId, sheetId)).orderBy(asc(designLaborSheetEntries.id));
      return rows.map((row) => ({ id: row.id, rowKey: row.rowKey, field: row.field, value: num(row.value), source: row.source, enteredByUserId: row.enteredByUserId, enteredAt: row.enteredAt }));
    },
    async insertEntries(sheetId, rows) {
      if (!rows.length) return;
      await db.insert(designLaborSheetEntries).values(rows.map((row) => ({ ...row, sheetId, value: row.value.toFixed(2) })));
    },
    async savedRates(contractorUserId, affiliateId) {
      const [own] = await db.select({ defaultsJson: contractorKitchenCostDefaults.defaultsJson })
        .from(contractorKitchenCostDefaults).where(eq(contractorKitchenCostDefaults.contractorUserId, contractorUserId)).limit(1);
      if (own?.defaultsJson) return parseRates(own.defaultsJson);
      if (affiliateId == null) return [];
      const [store] = await db.select({ json: affiliates.kitchenCostDefaultsJson })
        .from(affiliates).where(and(eq(affiliates.id, affiliateId), eq(affiliates.userId, contractorUserId))).limit(1);
      return parseRates(store?.json);
    },
    async sheetSize(contractorUserId) {
      if (contractorUserId == null) return DEFAULT_DRYWALL_SHEET_SQFT;
      const [row] = await db.select({ size: contractorLaborSettings.drywallSheetSqFt })
        .from(contractorLaborSettings).where(eq(contractorLaborSettings.contractorUserId, contractorUserId)).limit(1);
      const size = num(row?.size);
      return size > 0 ? size : DEFAULT_DRYWALL_SHEET_SQFT;
    },
    async saveSheetSize(contractorUserId, sqFt) {
      await db.insert(contractorLaborSettings)
        .values({ contractorUserId, drywallSheetSqFt: sqFt.toFixed(2) })
        .onDuplicateKeyUpdate({ set: { drywallSheetSqFt: sqFt.toFixed(2) } });
    },
  };
}
