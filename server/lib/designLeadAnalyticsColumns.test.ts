import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  designLeadAnalyticsColumnsAvailable,
  resetDesignLeadAnalyticsColumnsCache,
  withDesignLeadAnalytics,
  writeDesignLeadAnalytics,
} from "./designLeadAnalyticsColumns";
import { EMPTY_DESIGN_LEAD_ANALYTICS } from "./designLeadAnalytics";

function unknownColumn(column: string): Error {
  return Object.assign(new Error(`Unknown column '${column}' in 'field list'`), {
    code: "ER_BAD_FIELD_ERROR",
    errno: 1054,
    sqlMessage: `Unknown column '${column}' in 'field list'`,
  });
}

describe("design lead analytics missing-column fallback", () => {
  beforeEach(() => {
    resetDesignLeadAnalyticsColumnsCache();
  });

  it("treats a missing 0322 column set as unavailable", async () => {
    const db = {
      execute: vi.fn(async () => [[{ columnCount: 0 }]]),
    };
    await expect(designLeadAnalyticsColumnsAvailable(db)).resolves.toBe(false);
  });

  it("returns null visit fields from listLeads-style rows when the columns are absent", async () => {
    const db = {
      execute: vi.fn(async () => [[{ columnCount: 0 }]]),
      select: vi.fn(() => {
        throw unknownColumn("city");
      }),
      update: vi.fn(),
    };
    const rows = await withDesignLeadAnalytics(db, [{ id: 9, email: "visitor@example.com" }]);
    expect(rows).toEqual([{ id: 9, email: "visitor@example.com", ...EMPTY_DESIGN_LEAD_ANALYTICS }]);
    expect(db.select).not.toHaveBeenCalled();
  });

  it("does not throw from lead capture when writing analytics before the SQL has run", async () => {
    const db = {
      execute: vi.fn(async () => [[{ columnCount: 0 }]]),
      select: vi.fn(() => {
        throw unknownColumn("city");
      }),
      update: vi.fn(() => {
        throw unknownColumn("city");
      }),
    };
    await expect(writeDesignLeadAnalytics(db, 9, {
      ...EMPTY_DESIGN_LEAD_ANALYTICS,
      city: "Sarasota",
    })).resolves.toBeUndefined();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("still degrades if a write races ahead of a stale present cache", async () => {
    const db = {
      execute: vi.fn(async () => [[{ columnCount: 10 }]]),
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => {
              throw unknownColumn("design_leads.city");
            },
          }),
        }),
      })),
      update: vi.fn(),
    };
    await expect(writeDesignLeadAnalytics(db, 9, EMPTY_DESIGN_LEAD_ANALYTICS)).resolves.toBeUndefined();
  });
});
