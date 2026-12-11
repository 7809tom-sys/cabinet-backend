import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LaborSheetStore, SheetEntry, SheetRecord } from "./lib/laborSheetStore";

/**
 * Who can reach a design's labor sheet. In-memory store; the router's rules
 * are what is tested. Two stores: First Class (id 1) and Michael's (id 2).
 */
type Mem = {
  tables: boolean;
  designs: Record<number, { id: number; userId: number | null; affiliateId: number | null }>;
  users: Record<number, { id: number; role: string; email: string }>;
  owners: Record<number, number[]>; // userId -> owned store ids
  crm: Record<number, number[]>; // userId -> stores with CRM access
  sheets: SheetRecord[];
  entries: Array<SheetEntry & { sheetId: number }>;
  rates: Record<number, Array<{ description: string; materialUnitCost: number; laborUnitCost: number }>>;
  sizes: Record<number, number>;
};
let mem: Mem;

function memStore(): LaborSheetStore {
  return {
    tablesAvailable: async () => mem.tables,
    loadDesign: async (id) => mem.designs[id] ?? null,
    loadUser: async (id) => mem.users[id] ?? null,
    crmAffiliateIds: async (user) => mem.crm[user.id] ?? [],
    ownedAffiliateIds: async (id) => mem.owners[id] ?? [],
    findSheet: async (designId) => mem.sheets.find((s) => s.designId === designId) ?? null,
    createSheet: async (sheet) => {
      const existing = mem.sheets.find((s) => s.designId === sheet.designId);
      if (existing) return existing;
      const created = { ...sheet, id: mem.sheets.length + 1, planBacksplashSqFt: 50 };
      mem.sheets.push(created);
      return created;
    },
    listEntries: async (sheetId) => mem.entries.filter((e) => e.sheetId === sheetId),
    insertEntries: async (sheetId, rows) => {
      for (const row of rows) mem.entries.push({ ...row, sheetId, id: mem.entries.length + 1, enteredAt: new Date() });
    },
    savedRates: async (userId) => mem.rates[userId] ?? [],
    sheetSize: async (userId) => (userId != null && mem.sizes[userId]) || 32,
    saveSheetSize: async (userId, size) => { mem.sizes[userId] = size; },
  };
}

vi.mock("./db", () => ({ getDb: vi.fn(async () => ({})) }));
vi.mock("./lib/laborSheetStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/laborSheetStore")>()),
  dbLaborSheetStore: () => memStore(),
}));

import { laborSheetRouter } from "./routers/laborSheet";

const ADMIN = { id: 1, role: "admin", email: "admin@example.com" };
const FC_CONTRACTOR = { id: 10, role: "contractor", email: "fc-pro@example.com" };
const MC_CONTRACTOR = { id: 11, role: "contractor", email: "mc-pro@example.com" };
const FC_OWNER = { id: 20, role: "partner", email: "owner@firstclass.example" };
const MC_OWNER = { id: 21, role: "partner", email: "owner@michaels.example" };
const HOMEOWNER = { id: 30, role: "user", email: "pat@example.com" };

const as = (user: { id: number; role: string; email: string }) => laborSheetRouter.createCaller({ user, req: { headers: {} } } as any);

beforeEach(() => {
  mem = {
    tables: true,
    designs: {
      100: { id: 100, userId: FC_CONTRACTOR.id, affiliateId: 1 }, // contractor's design at First Class
      200: { id: 200, userId: HOMEOWNER.id, affiliateId: 1 }, // homeowner's design at First Class
      300: { id: 300, userId: FC_OWNER.id, affiliateId: 1 }, // First Class owner installs
    },
    users: Object.fromEntries([ADMIN, FC_CONTRACTOR, MC_CONTRACTOR, FC_OWNER, MC_OWNER, HOMEOWNER].map((u) => [u.id, u])),
    owners: { [FC_OWNER.id]: [1], [MC_OWNER.id]: [2] },
    crm: { [FC_OWNER.id]: [1], [MC_OWNER.id]: [2] },
    sheets: [],
    entries: [],
    rates: { [FC_CONTRACTOR.id]: [{ description: "Demo", materialUnitCost: 0, laborUnitCost: 150 }, { description: "Counter top", materialUnitCost: 60, laborUnitCost: 12 }] },
    sizes: {},
  };
});

describe("labor sheet access", () => {
  it("gives the contractor who made the design the full sheet, all 30 rows, with his saved rates", async () => {
    const sheet = await as(FC_CONTRACTOR).get({ designId: 100 });
    expect(sheet).toMatchObject({ available: true, access: "full", canEdit: true, contractorUserId: FC_CONTRACTOR.id, sheetSqFt: 32 });
    if (sheet.available && sheet.access === "full") {
      expect(sheet.rows).toHaveLength(30);
      expect(sheet.rows.find((r) => r.rowKey === "Demo")?.laborUnitCost).toBe(150);
      // Saved countertop MATERIAL rate is never applied: install labor only.
      expect(sheet.rows.find((r) => r.rowKey === "Counter top")?.materialUnitCost).toBe(0);
      expect(sheet.suggestions.drywallSqFt).toBe(50);
    }
  });

  it("gives a homeowner NOTHING, even on the design they saved themselves", async () => {
    await expect(as(HOMEOWNER).get({ designId: 200 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as(HOMEOWNER).get({ designId: 100 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as(HOMEOWNER).history({ designId: 100 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as(HOMEOWNER).setValues({ designId: 100, changes: [{ rowKey: "Demo", field: "laborUnitCost", value: 1 }] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mem.entries.filter((e) => e.enteredByUserId === HOMEOWNER.id)).toHaveLength(0);
  });

  it("does not create a sheet for someone who may not see it", async () => {
    await expect(as(HOMEOWNER).get({ designId: 100 })).rejects.toBeTruthy();
    expect(mem.sheets).toHaveLength(0);
  });

  it("gives the store's affiliate dollar totals only", async () => {
    await as(FC_CONTRACTOR).setValues({ designId: 100, changes: [{ rowKey: "Demo", field: "laborQuantity", value: 1 }] });
    const view = await as(FC_OWNER).get({ designId: 100 });
    expect(view).toEqual({ available: true, access: "totals", totals: { material: 0, labor: 150, total: 150 } });
    await expect(as(FC_OWNER).history({ designId: 100 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as(FC_OWNER).setValues({ designId: 100, changes: [{ rowKey: "Demo", field: "laborQuantity", value: 9 }] })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("gives another store's affiliate and contractor nothing", async () => {
    await expect(as(MC_OWNER).get({ designId: 100 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as(MC_CONTRACTOR).get({ designId: 100 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("leaves a homeowner's design unowned: admin sees it read-only, no contractor yet", async () => {
    const view = await as(ADMIN).get({ designId: 200 });
    expect(view).toMatchObject({ access: "full", canEdit: false, contractorUserId: null });
    await expect(as(ADMIN).setValues({ designId: 200, changes: [{ rowKey: "Demo", field: "laborQuantity", value: 1 }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(as(FC_CONTRACTOR).get({ designId: 200 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("makes the store owner the contractor on designs he saves himself", async () => {
    expect(await as(FC_OWNER).get({ designId: 300 })).toMatchObject({ access: "full", canEdit: true, contractorUserId: FC_OWNER.id });
  });

  it("answers 'not available' before SQL 0317 has run, and creates nothing", async () => {
    mem.tables = false;
    expect(await as(FC_CONTRACTOR).get({ designId: 100 })).toEqual({ available: false });
    expect(mem.sheets).toHaveLength(0);
  });
});

describe("editing", () => {
  it("keeps every edit as dated history and shows the newest", async () => {
    const caller = as(FC_CONTRACTOR);
    await caller.setValues({ designId: 100, changes: [{ rowKey: "Demo", field: "laborQuantity", value: 1 }] });
    const after = await caller.setValues({ designId: 100, changes: [{ rowKey: "Demo", field: "laborQuantity", value: 2 }] });
    if (after.available && after.access === "full") expect(after.totals.labor).toBe(300);
    const history = await caller.history({ designId: 100, rowKey: "Demo" });
    expect(history.filter((h) => h.field === "laborQuantity").map((h) => h.value)).toEqual([2, 1]);
    expect(history.every((h) => h.enteredAt instanceof Date)).toBe(true);
  });

  it("counts drywall sheets from square feet: 50 sq ft = 2 sheets of labor", async () => {
    const view = await as(FC_CONTRACTOR).setValues({ designId: 100, changes: [
      { rowKey: "Sheet Rock, Mud and Tape", field: "areaSqFt", value: 50, source: "plan_suggestion" },
      { rowKey: "Sheet Rock, Mud and Tape", field: "laborUnitCost", value: 40 },
    ] });
    if (view.available && view.access === "full") {
      const row = view.rows.find((r) => r.rowKey === "Sheet Rock, Mud and Tape")!;
      expect(row).toMatchObject({ areaSqFt: 50, sheets: 2, laborTotal: 80 });
    }
    expect(mem.entries.find((e) => e.field === "areaSqFt")?.source).toBe("plan_suggestion");
  });

  it("uses the contractor's own sheet size", async () => {
    await as(FC_CONTRACTOR).saveMySettings({ drywallSheetSqFt: 48 });
    const view = await as(FC_CONTRACTOR).setValues({ designId: 100, changes: [{ rowKey: "Sheet Rock, Mud and Tape", field: "areaSqFt", value: 50 }] });
    if (view.available && view.access === "full") {
      expect(view.sheetSqFt).toBe(48);
      expect(view.rows.find((r) => r.rowKey === "Sheet Rock, Mud and Tape")?.sheets).toBe(2);
    }
  });

  it("refuses typed drywall quantities, countertop material, unknown rows and negatives", async () => {
    const caller = as(FC_CONTRACTOR);
    await expect(caller.setValues({ designId: 100, changes: [{ rowKey: "Sheet Rock, Mud and Tape", field: "laborQuantity", value: 1 }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.setValues({ designId: 100, changes: [{ rowKey: "Counter top", field: "materialUnitCost", value: 50 }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.setValues({ designId: 100, changes: [{ rowKey: "Granite", field: "laborQuantity", value: 1 }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.setValues({ designId: 100, changes: [{ rowKey: "Demo", field: "laborQuantity", value: -2 }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("records a faked 'plan suggestion' as typed", async () => {
    await as(FC_CONTRACTOR).setValues({ designId: 100, changes: [{ rowKey: "Sheet Rock, Mud and Tape", field: "areaSqFt", value: 77, source: "plan_suggestion" }] });
    expect(mem.entries.find((e) => e.field === "areaSqFt")?.source).toBe("typed");
  });

  it("does not let a homeowner save labor settings", async () => {
    await expect(as(HOMEOWNER).saveMySettings({ drywallSheetSqFt: 40 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
