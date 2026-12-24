/**
 * Optional visit-analytics columns on design_leads (Tom, Dec 2026).
 *
 * docs/sql/0322_design_lead_analytics.tidb.sql adds city, region, country,
 * deviceType, browser, referrer, landingPage, utmSource, utmMedium, and
 * utmCampaign BY HAND. Until it has run, any query that names those columns
 * fails with "Unknown column". So these columns are deliberately NOT part of
 * the main `designLeads` table object in drizzle/schema.ts: a plain
 * `select().from(designLeads)` or an insert must never depend on 0322.
 *
 * They live on this narrow table object instead and are only read or written
 * after `designLeadAnalyticsColumnsAvailable` has seen them in
 * information_schema. Missing columns read as NULL, so lead capture and
 * design.listLeads keep working before the SQL is run.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { int, mysqlTable, varchar } from "drizzle-orm/mysql-core";
import {
  DESIGN_LEAD_ANALYTICS_FIELDS,
  EMPTY_DESIGN_LEAD_ANALYTICS,
  mergeFirstTouchAnalytics,
  type DesignLeadAnalytics,
} from "./designLeadAnalytics";

/** Same physical table as `designLeads`; only the id and the 0322 columns. */
export const designLeadVisitAnalytics = mysqlTable("design_leads", {
  id: int("id").primaryKey(),
  city: varchar("city", { length: 128 }),
  region: varchar("region", { length: 64 }),
  country: varchar("country", { length: 64 }),
  deviceType: varchar("deviceType", { length: 32 }),
  browser: varchar("browser", { length: 64 }),
  referrer: varchar("referrer", { length: 512 }),
  landingPage: varchar("landingPage", { length: 512 }),
  utmSource: varchar("utmSource", { length: 128 }),
  utmMedium: varchar("utmMedium", { length: 128 }),
  utmCampaign: varchar("utmCampaign", { length: 128 }),
});

export const DESIGN_LEAD_ANALYTICS_COLUMN_NAMES = DESIGN_LEAD_ANALYTICS_FIELDS;

/** How long a "columns missing" answer is trusted before information_schema is asked again. */
export const MISSING_COLUMNS_RECHECK_MS = 60_000;

type ExecDb = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };

let cache: { available: boolean; checkedAt: number } | null = null;

export function resetDesignLeadAnalyticsColumnsCache(): void {
  cache = null;
}

function firstRow(result: unknown): Record<string, unknown> | null {
  const rows = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  const first = Array.isArray(rows) ? rows[0] : null;
  return first && typeof first === "object" ? (first as Record<string, unknown>) : null;
}

function countFromExecuteResult(result: unknown): number {
  const first = firstRow(result);
  if (!first) return 0;
  const value = first.columnCount ?? Object.values(first)[0];
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function isUnknownColumnError(error: unknown): boolean {
  const text =
    String((error as { message?: unknown })?.message ?? error) +
    String((error as { cause?: { message?: unknown } })?.cause?.message ?? "");
  const code =
    (error as { code?: unknown; cause?: { code?: unknown } })?.code ??
    (error as { cause?: { code?: unknown } })?.cause?.code;
  return code === "ER_BAD_FIELD_ERROR" || /unknown column/i.test(text);
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function rowToAnalytics(row: Record<string, unknown> | null | undefined): DesignLeadAnalytics {
  if (!row) return { ...EMPTY_DESIGN_LEAD_ANALYTICS };
  return {
    city: asNullableString(row.city),
    region: asNullableString(row.region),
    country: asNullableString(row.country),
    deviceType: asNullableString(row.deviceType),
    browser: asNullableString(row.browser),
    referrer: asNullableString(row.referrer),
    landingPage: asNullableString(row.landingPage),
    utmSource: asNullableString(row.utmSource),
    utmMedium: asNullableString(row.utmMedium),
    utmCampaign: asNullableString(row.utmCampaign),
  };
}

/**
 * True once all ten 0322 columns exist on design_leads. A true answer is cached
 * for the life of the process; a false answer is rechecked every minute, so
 * storage turns on by itself shortly after Tom runs 0322, with no redeploy.
 * Any probe error reads as "not available" and never throws.
 */
export async function designLeadAnalyticsColumnsAvailable(db: ExecDb, now: number = Date.now()): Promise<boolean> {
  if (cache?.available) return true;
  if (cache && now - cache.checkedAt < MISSING_COLUMNS_RECHECK_MS) return false;
  let available = false;
  try {
    const result = await db.execute(sql`
      SELECT COUNT(*) AS columnCount
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = 'design_leads'
        AND column_name IN ('city','region','country','deviceType','browser','referrer','landingPage','utmSource','utmMedium','utmCampaign')
    `);
    available = countFromExecuteResult(result) >= DESIGN_LEAD_ANALYTICS_COLUMN_NAMES.length;
  } catch (error) {
    console.warn("[design lead analytics] column probe failed; treating columns as missing", error);
    available = false;
  }
  cache = { available, checkedAt: now };
  return available;
}

type AnalyticsDb = ExecDb & {
  select: (...args: any[]) => any;
  update: (...args: any[]) => any;
};

/**
 * Add the visit fields to each lead row. When the columns are missing (0322
 * not run) or the read fails, every row gets NULLs. Never throws.
 */
export async function withDesignLeadAnalytics<T extends { id: number }>(
  db: AnalyticsDb,
  rows: T[],
): Promise<Array<T & DesignLeadAnalytics>> {
  const empty = () => rows.map((row) => ({ ...row, ...EMPTY_DESIGN_LEAD_ANALYTICS }));
  if (rows.length === 0) return [];
  if (!(await designLeadAnalyticsColumnsAvailable(db))) return empty();
  try {
    const ids = Array.from(new Set(rows.map((row) => row.id)));
    const stored: Array<{ id: number } & DesignLeadAnalytics> = [];
    for (let start = 0; start < ids.length; start += 1000) {
      const chunk = ids.slice(start, start + 1000);
      const part = await db
        .select({
          id: designLeadVisitAnalytics.id,
          city: designLeadVisitAnalytics.city,
          region: designLeadVisitAnalytics.region,
          country: designLeadVisitAnalytics.country,
          deviceType: designLeadVisitAnalytics.deviceType,
          browser: designLeadVisitAnalytics.browser,
          referrer: designLeadVisitAnalytics.referrer,
          landingPage: designLeadVisitAnalytics.landingPage,
          utmSource: designLeadVisitAnalytics.utmSource,
          utmMedium: designLeadVisitAnalytics.utmMedium,
          utmCampaign: designLeadVisitAnalytics.utmCampaign,
        })
        .from(designLeadVisitAnalytics)
        .where(inArray(designLeadVisitAnalytics.id, chunk));
      stored.push(...part.map((row: Record<string, unknown>) => ({ id: Number(row.id), ...rowToAnalytics(row) })));
    }
    const byId = new Map(stored.map((row) => [row.id, row]));
    return rows.map((row) => {
      const hit = byId.get(row.id);
      return { ...row, ...(hit ? rowToAnalytics(hit) : EMPTY_DESIGN_LEAD_ANALYTICS) };
    });
  } catch (error) {
    if (isUnknownColumnError(error)) resetDesignLeadAnalyticsColumnsCache();
    console.warn("[design lead analytics] read failed; returning leads without visit details", error);
    return empty();
  }
}

/**
 * Store first-touch visit details on a lead. Later launches fill only empty
 * fields. Never throws: a missing column or a write error leaves the lead row
 * itself unchanged.
 */
export async function writeDesignLeadAnalytics(
  db: AnalyticsDb,
  leadId: number,
  incoming: DesignLeadAnalytics,
): Promise<void> {
  if (!Number.isInteger(leadId) || leadId <= 0) return;
  if (!(await designLeadAnalyticsColumnsAvailable(db))) return;
  try {
    const [current] = await db
      .select({
        id: designLeadVisitAnalytics.id,
        city: designLeadVisitAnalytics.city,
        region: designLeadVisitAnalytics.region,
        country: designLeadVisitAnalytics.country,
        deviceType: designLeadVisitAnalytics.deviceType,
        browser: designLeadVisitAnalytics.browser,
        referrer: designLeadVisitAnalytics.referrer,
        landingPage: designLeadVisitAnalytics.landingPage,
        utmSource: designLeadVisitAnalytics.utmSource,
        utmMedium: designLeadVisitAnalytics.utmMedium,
        utmCampaign: designLeadVisitAnalytics.utmCampaign,
      })
      .from(designLeadVisitAnalytics)
      .where(eq(designLeadVisitAnalytics.id, leadId))
      .limit(1);
    const merged = mergeFirstTouchAnalytics(rowToAnalytics(current), incoming);
    await db.update(designLeadVisitAnalytics).set(merged).where(eq(designLeadVisitAnalytics.id, leadId));
  } catch (error) {
    if (isUnknownColumnError(error)) resetDesignLeadAnalyticsColumnsCache();
    console.warn("[design lead analytics] write failed; lead capture continues", error);
  }
}
