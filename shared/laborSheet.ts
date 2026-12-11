/**
 * The contractor's per-design labor sheet: the 30 Kitchen Cost Sheet rows,
 * each with material and labor quantity and unit cost. The contractor types
 * every value; this file only validates and totals them.
 *
 * Rules (Tom and Rich, Dec 2026):
 *  - "Sheet Rock, Mud and Tape" (drywall) is entered in square feet. Material
 *    AND labor quantity are whole sheets, rounded UP: ceil(sq ft / sheet size).
 *    Sheet size is the contractor's setting, default 32 sq ft (4 ft x 8 ft).
 *  - "Counter top" is install labor only: its material fields are always 0.
 *  - Quantities and square feet accept 0.1; unit costs accept 0.01. Units for
 *    the other rows are pending Rich's check, so no row is whole-number yet
 *    except the counted drywall sheets.
 *  - All totals are computed in cents so rounding never drifts.
 */
import { KITCHEN_COST_SHEET_DESCRIPTIONS, type KitchenCostSheetDescription } from "./kitchenCostSheet";

export const LABOR_SHEET_ROWS = KITCHEN_COST_SHEET_DESCRIPTIONS;
export type LaborSheetRowKey = KitchenCostSheetDescription;

export const LABOR_SHEET_FIELDS = ["materialQuantity", "materialUnitCost", "laborQuantity", "laborUnitCost", "areaSqFt"] as const;
export type LaborSheetField = (typeof LABOR_SHEET_FIELDS)[number];

export const LABOR_SHEET_SOURCES = ["typed", "plan_suggestion", "saved_rate"] as const;
export type LaborSheetSource = (typeof LABOR_SHEET_SOURCES)[number];

export const DRYWALL_ROW: LaborSheetRowKey = "Sheet Rock, Mud and Tape";
export const LABOR_ONLY_ROWS: readonly LaborSheetRowKey[] = ["Counter top"];
export const DEFAULT_DRYWALL_SHEET_SQFT = 32;
export const MAX_LABOR_SHEET_VALUE = 10_000_000;

export type LaborSheetRowValues = Record<LaborSheetField, number>;
export type LaborSheetValues = Partial<Record<string, Partial<LaborSheetRowValues>>>;

export type LaborSheetRow = {
  rowKey: LaborSheetRowKey;
  materialQuantity: number;
  materialUnitCost: number;
  laborQuantity: number;
  laborUnitCost: number;
  /** Drywall row only: the square feet the contractor entered. */
  areaSqFt: number | null;
  /** Drywall row only: whole sheets counted from areaSqFt. */
  sheets: number | null;
  materialTotal: number;
  laborTotal: number;
};

export type LaborSheetTotals = { material: number; labor: number; total: number };

export function isLaborSheetRowKey(value: string): value is LaborSheetRowKey {
  return (LABOR_SHEET_ROWS as readonly string[]).includes(value);
}

/** Which fields a contractor may type on a row. */
export function editableFields(rowKey: LaborSheetRowKey): LaborSheetField[] {
  if (rowKey === DRYWALL_ROW) return ["areaSqFt", "materialUnitCost", "laborUnitCost"];
  if (LABOR_ONLY_ROWS.includes(rowKey)) return ["laborQuantity", "laborUnitCost"];
  return ["materialQuantity", "materialUnitCost", "laborQuantity", "laborUnitCost"];
}

/**
 * Round a typed value to what the sheet stores: 0.01 for unit costs, 0.1 for
 * quantities and square feet. Returns null for anything that is not a finite,
 * non-negative number within range.
 */
export function normalizeLaborSheetValue(field: LaborSheetField, value: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_LABOR_SHEET_VALUE) return null;
  const isCost = field === "materialUnitCost" || field === "laborUnitCost";
  return isCost ? Math.round(value * 100) / 100 : Math.round(value * 10) / 10;
}

/** Whole sheets for an area, always rounded up. 50 sq ft at 32 = 2; 64 at 32 = 2; 0 = 0. */
export function drywallSheets(areaSqFt: number, sheetSqFt: number = DEFAULT_DRYWALL_SHEET_SQFT): number {
  const area = Math.round(Math.max(0, Number(areaSqFt) || 0) * 100);
  const size = Math.round((Number(sheetSqFt) > 0 ? Number(sheetSqFt) : DEFAULT_DRYWALL_SHEET_SQFT) * 100);
  if (area === 0) return 0;
  return Math.ceil(area / size);
}

const cents = (value: number) => Math.round(value * 100);

export function computeLaborSheet(values: LaborSheetValues, sheetSqFt: number = DEFAULT_DRYWALL_SHEET_SQFT): { rows: LaborSheetRow[]; totals: LaborSheetTotals } {
  let materialCents = 0;
  let laborCents = 0;
  const rows = LABOR_SHEET_ROWS.map((rowKey): LaborSheetRow => {
    const v = values[rowKey] ?? {};
    const materialUnitCost = LABOR_ONLY_ROWS.includes(rowKey) ? 0 : v.materialUnitCost ?? 0;
    const laborUnitCost = v.laborUnitCost ?? 0;
    let materialQuantity = LABOR_ONLY_ROWS.includes(rowKey) ? 0 : v.materialQuantity ?? 0;
    let laborQuantity = v.laborQuantity ?? 0;
    let areaSqFt: number | null = null;
    let sheets: number | null = null;
    if (rowKey === DRYWALL_ROW) {
      areaSqFt = v.areaSqFt ?? 0;
      sheets = drywallSheets(areaSqFt, sheetSqFt);
      materialQuantity = sheets;
      laborQuantity = sheets;
    }
    // Quantity has one decimal, cost two: quantity x 10 times cost x 100 is
    // exact in integers; divide by 10 and round once to whole cents.
    const materialLine = Math.round((Math.round(materialQuantity * 10) * cents(materialUnitCost)) / 10);
    const laborLine = Math.round((Math.round(laborQuantity * 10) * cents(laborUnitCost)) / 10);
    materialCents += materialLine;
    laborCents += laborLine;
    return {
      rowKey,
      materialQuantity,
      materialUnitCost,
      laborQuantity,
      laborUnitCost,
      areaSqFt,
      sheets,
      materialTotal: materialLine / 100,
      laborTotal: laborLine / 100,
    };
  });
  return {
    rows,
    totals: { material: materialCents / 100, labor: laborCents / 100, total: (materialCents + laborCents) / 100 },
  };
}

/** Newest entry per row and field wins. Entries must be in id order. */
export function currentLaborSheetValues(
  entries: ReadonlyArray<{ rowKey: string; field: string; value: number | string }>,
): LaborSheetValues {
  const values: LaborSheetValues = {};
  for (const entry of entries) {
    if (!isLaborSheetRowKey(entry.rowKey)) continue;
    if (!(LABOR_SHEET_FIELDS as readonly string[]).includes(entry.field)) continue;
    const n = Number(entry.value);
    if (!Number.isFinite(n)) continue;
    (values[entry.rowKey] ??= {})[entry.field as LaborSheetField] = n;
  }
  return values;
}
