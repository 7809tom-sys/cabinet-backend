import { afterEach, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { eq } from "drizzle-orm";
import { pelicanProducts } from "../../drizzle/pelicanSchema";
import {
  PELICAN_USABLE_AS_FLOOR_MIGRATION_MESSAGE,
  PELICAN_USABLE_AS_FLOOR_MISSING_TTL_MS,
  PelicanUsableAsFloorSchemaError,
  installMysqlPoolUsableAsFloorGuard,
  pelicanUsableAsFloorColumnState,
  pelicanUsableAsFloorStateFromProbe,
  rememberPelicanUsableAsFloorColumn,
  resetPelicanUsableAsFloorColumnCache,
  rewriteSelectWithoutUsableAsFloor,
  runWithPelicanUsableAsFloorFallback,
  sqlMentionsUsableAsFloorColumn,
  usableAsFloorColumnWrite,
} from "./pelicanUsableAsFloorSchema";

afterEach(() => {
  resetPelicanUsableAsFloorColumnCache();
});

function missingColumn(): Error {
  const error = new Error("Failed query: select `pelican_products`.`usableAsFloor`");
  (error as { cause?: unknown }).cause = {
    code: "ER_BAD_FIELD_ERROR",
    errno: 1054,
    sqlMessage: "Unknown column 'usableAsFloor' in 'field list'",
  };
  return error;
}

describe("pelican usableAsFloor without the column", () => {
  it("reads the probe as missing until both the table and the flag are visible", () => {
    expect(pelicanUsableAsFloorStateFromProbe([])).toBe("unknown");
    expect(pelicanUsableAsFloorStateFromProbe([{ COLUMN_NAME: "id" }])).toBe("missing");
    expect(pelicanUsableAsFloorStateFromProbe([
      { columnName: "id" },
      { columnName: "usableAsFloor" },
    ])).toBe("present");
  });

  it("rewrites a catalog select to NULL and leaves updates untouched", async () => {
    const pool = mysql.createPool({ host: "127.0.0.1", user: "unused", database: "unused", connectionLimit: 1 });
    try {
      const db = drizzle(pool);
      const full = db.select().from(pelicanProducts).limit(1).toSQL();
      expect(sqlMentionsUsableAsFloorColumn(full.sql)).toBe(true);
      const rewritten = rewriteSelectWithoutUsableAsFloor(full.sql);
      expect(rewritten).not.toMatch(/`pelican_products`\.`usableAsFloor`/);
      expect(rewritten).toContain("NULL AS `usableAsFloor`");
      expect(rewritten).toContain("`id`");
      expect(rewritten).toContain("`category`");
      const update = db.update(pelicanProducts).set({ name: "Carbon Hex", usableAsFloor: true }).where(eq(pelicanProducts.id, 4)).toSQL();
      expect(sqlMentionsUsableAsFloorColumn(update.sql)).toBe(true);
      expect(/^\s*select\b/i.test(update.sql)).toBe(false);
      expect(rewriteSelectWithoutUsableAsFloor(rewritten)).toBe(rewritten);
    } finally {
      await pool.end();
    }
  });

  it("retries a select as usableAsFloor NULL and caches the miss", async () => {
    const seen: string[] = [];
    const rows = await runWithPelicanUsableAsFloorFallback(
      "select `pelican_products`.`id`, `pelican_products`.`usableAsFloor` from `pelican_products`",
      async (sqlText) => {
        seen.push(sqlText);
        if (sqlText.includes("`pelican_products`.`usableAsFloor`")) throw missingColumn();
        return [{ id: 4, usableAsFloor: null }];
      },
    );
    expect(rows).toEqual([{ id: 4, usableAsFloor: null }]);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain("NULL AS `usableAsFloor`");
    expect(pelicanUsableAsFloorColumnState()).toBe("missing");
  });

  it("does not ask for the column again until the short cache expires", async () => {
    rememberPelicanUsableAsFloorColumn(false, 1_000);
    const run = vi.fn(async (sqlText: string) => sqlText);
    await runWithPelicanUsableAsFloorFallback("select `pelican_products`.`usableAsFloor` from `pelican_products`", run, 1_000 + 1_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).not.toContain("`pelican_products`.`usableAsFloor`");
    resetPelicanUsableAsFloorColumnCache();
    rememberPelicanUsableAsFloorColumn(false, 1_000);
    await runWithPelicanUsableAsFloorFallback(
      "select `pelican_products`.`usableAsFloor` from `pelican_products`",
      run,
      1_000 + PELICAN_USABLE_AS_FLOOR_MISSING_TTL_MS + 1,
    );
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]?.[0]).toContain("`usableAsFloor`");
  });

  it("refuses a write of the flag when the column is missing", async () => {
    rememberPelicanUsableAsFloorColumn(false);
    const run = vi.fn(async () => []);
    await expect(runWithPelicanUsableAsFloorFallback(
      "update `pelican_products` set `usableAsFloor` = ? where `id` = ?",
      run,
    )).rejects.toBeInstanceOf(PelicanUsableAsFloorSchemaError);
    expect(run).not.toHaveBeenCalled();
    expect(usableAsFloorColumnWrite("missing", true)).toEqual({ error: PELICAN_USABLE_AS_FLOOR_MIGRATION_MESSAGE });
    expect(usableAsFloorColumnWrite("missing", false)).toEqual({ error: PELICAN_USABLE_AS_FLOOR_MIGRATION_MESSAGE });
    expect(usableAsFloorColumnWrite("unknown", undefined)).toEqual({});
    expect(usableAsFloorColumnWrite("present", true)).toEqual({ usableAsFloor: true });
    expect(usableAsFloorColumnWrite("present", false)).toEqual({ usableAsFloor: false });
  });

  it("rewrites pool selects after the column is known to be missing", async () => {
    rememberPelicanUsableAsFloorColumn(false);
    const seen: string[] = [];
    const connection = {
      query: async (sql: { sql: string } | string) => {
        seen.push(typeof sql === "string" ? sql : sql.sql);
        return [[]];
      },
      execute: async (sql: string) => {
        seen.push(sql);
        return [[]];
      },
    };
    const pool = {
      query: async (sql: { sql: string } | string) => {
        seen.push(typeof sql === "string" ? sql : sql.sql);
        return [[]];
      },
      execute: async (sql: string) => {
        seen.push(sql);
        return [[]];
      },
      getConnection: async () => connection,
    };
    installMysqlPoolUsableAsFloorGuard(pool);
    await pool.query({ sql: "select `pelican_products`.`id`, `pelican_products`.`usableAsFloor` from `pelican_products`" }, []);
    const tx = await pool.getConnection();
    await tx.execute("select `usableAsFloor` from `pelican_products`");
    expect(seen.every((sqlText) => sqlText.includes("NULL AS `usableAsFloor`"))).toBe(true);
    expect(seen.every((sqlText) => !sqlText.includes("`pelican_products`.`usableAsFloor`"))).toBe(true);
  });
});
