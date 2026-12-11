import { describe, expect, it } from "vitest";
import {
  DRYWALL_ROW,
  LABOR_SHEET_ROWS,
  computeLaborSheet,
  currentLaborSheetValues,
  drywallSheets,
  editableFields,
  normalizeLaborSheetValue,
} from "./laborSheet";

describe("drywall sheets round UP to whole sheets", () => {
  it.each([
    [50, 32, 2],
    [64, 32, 2],
    [64.1, 32, 3],
    [0.1, 32, 1],
    [0, 32, 0],
    [32, 32, 1],
    [96, 48, 2],
    [97, 48, 3],
  ])("%s sq ft at %s sq ft per sheet = %s sheets", (area, size, sheets) => {
    expect(drywallSheets(area, size)).toBe(sheets);
  });

  it("defaults to a 32 sq ft (4 x 8) sheet", () => {
    expect(drywallSheets(50)).toBe(2);
  });

  it("charges labor AND material on the sheet count, not the square feet", () => {
    const { rows, totals } = computeLaborSheet({ [DRYWALL_ROW]: { areaSqFt: 50, laborUnitCost: 40, materialUnitCost: 15 } }, 32);
    const row = rows.find((r) => r.rowKey === DRYWALL_ROW)!;
    expect(row.areaSqFt).toBe(50);
    expect(row.sheets).toBe(2);
    expect(row.laborQuantity).toBe(2);
    expect(row.laborTotal).toBe(80);
    expect(row.materialTotal).toBe(30);
    expect(totals).toEqual({ material: 30, labor: 80, total: 110 });
  });

  it("recounts when the sheet size changes", () => {
    const values = { [DRYWALL_ROW]: { areaSqFt: 50, laborUnitCost: 40 } };
    expect(computeLaborSheet(values, 32).totals.labor).toBe(80);
    expect(computeLaborSheet(values, 48).totals.labor).toBe(80);
    expect(computeLaborSheet(values, 24).totals.labor).toBe(120);
  });
});

describe("the sheet", () => {
  it("always has all 30 rows, every value 0 when nothing is entered", () => {
    const { rows, totals } = computeLaborSheet({});
    expect(rows).toHaveLength(30);
    expect(rows.map((r) => r.rowKey)).toEqual([...LABOR_SHEET_ROWS]);
    expect(rows.every((r) => r.materialQuantity === 0 && r.laborQuantity === 0 && r.materialTotal === 0 && r.laborTotal === 0)).toBe(true);
    expect(totals).toEqual({ material: 0, labor: 0, total: 0 });
  });

  it("never bills countertop material: Counter top is install labor only", () => {
    expect(editableFields("Counter top")).toEqual(["laborQuantity", "laborUnitCost"]);
    const { rows } = computeLaborSheet({ "Counter top": { materialQuantity: 40, materialUnitCost: 55, laborQuantity: 40, laborUnitCost: 12 } });
    const row = rows.find((r) => r.rowKey === "Counter top")!;
    expect(row.materialTotal).toBe(0);
    expect(row.laborTotal).toBe(480);
  });

  it("totals decimals exactly in cents", () => {
    const { totals } = computeLaborSheet({ "Toe kick": { laborQuantity: 12.5, laborUnitCost: 3.33 }, Fillers: { materialQuantity: 0.1, materialUnitCost: 0.07 } });
    expect(totals.labor).toBe(41.63);
    expect(totals.material).toBe(0.01);
  });

  it("keeps 0.1 for quantities and square feet, 0.01 for unit costs, and refuses bad numbers", () => {
    expect(normalizeLaborSheetValue("laborQuantity", 12.54)).toBe(12.5);
    expect(normalizeLaborSheetValue("areaSqFt", 50.06)).toBe(50.1);
    expect(normalizeLaborSheetValue("laborUnitCost", 3.335)).toBe(3.34);
    expect(normalizeLaborSheetValue("laborQuantity", -1)).toBeNull();
    expect(normalizeLaborSheetValue("laborQuantity", Number.NaN)).toBeNull();
  });

  it("uses the newest entry per row and field", () => {
    const values = currentLaborSheetValues([
      { rowKey: "Demo", field: "laborUnitCost", value: "100.00" },
      { rowKey: "Demo", field: "laborUnitCost", value: "125.00" },
      { rowKey: "Not a row", field: "laborUnitCost", value: "1" },
    ]);
    expect(values.Demo?.laborUnitCost).toBe(125);
    expect(Object.keys(values)).toEqual(["Demo"]);
  });
});
