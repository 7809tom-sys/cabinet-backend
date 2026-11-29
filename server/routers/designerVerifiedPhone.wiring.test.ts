import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The verified number has to be readable by sales staff, and the free three have
 * to start at verification rather than at first save. Both are checked against
 * the sources: exercising them needs a database and Twilio.
 */
const lib = readFileSync(new URL("../lib/designerAccess.ts", import.meta.url), "utf8");
const router = readFileSync(new URL("./design.ts", import.meta.url), "utf8");
const sql = readFileSync(new URL("../../docs/sql/0298_designer_verified_phone.tidb.sql", import.meta.url), "utf8");
const schema = readFileSync(new URL("../../drizzle/schema.ts", import.meta.url), "utf8");

describe("verified phone reaches the CRM", () => {
  it("stores the number itself, not only a hash", () => {
    expect(lib).toContain("phoneE164: normalized");
    expect(schema).toContain('phoneE164: varchar("phoneE164"');
  });

  it("starts the free allowance at the first verification and never moves it", () => {
    expect(lib).toContain("freeAllowanceStartedAt");
    expect(lib).toContain("...(existing.freeAllowanceStartedAt ? {} : { freeAllowanceStartedAt: now })");
  });

  it("exposes the proven number and its time for CRM use", () => {
    expect(lib).toContain("export async function loadVerifiedPhone");
    expect(lib).toContain("verifiedAt: row.phoneVerifiedAt");
  });

  it("writes it beside the customer phone instead of over it", () => {
    expect(router).toContain("verifiedPhone: a.verifiedPhone.phone");
    expect(router).toContain("verifiedPhoneAt: a.verifiedPhone.verifiedAt");
    // The homeowner number must still be written as before.
    expect(router).toContain("contactPhone: c.phone.trim()");
  });

  it("passes the verified number on every design-save path", () => {
    expect(router.match(/loadVerifiedPhone\(db, userId\)/g)?.length).toBe(2);
    expect(router.match(/verifiedPhone \}/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("never returns the full number to the browser", () => {
    // The status view projects only the last four digits.
    expect(lib).not.toMatch(/phoneE164:\s*row\.phoneE164/);
    expect(lib).toContain("phoneLast4: row.phoneLast4 ?? null");
  });

  it("ships the migration for all four columns", () => {
    for (const column of ["phoneE164", "freeAllowanceStartedAt", "verifiedPhone", "verifiedPhoneAt"]) {
      expect(sql).toContain(column);
    }
    expect(sql).toContain("ADD COLUMN");
  });
});
