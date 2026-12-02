/**
 * pelican_products.usableAsFloor is selected by every full catalog read once
 * it is on the Drizzle table. This guard lets list, bySlug, and byCategory
 * return usableAsFloor=null until the column exists, and turns an admin save
 * of the flag into a clear error instead of an unknown-column failure.
 *
 * Run docs/sql/0306_pelican_mosaic_usable_as_floor.tidb.sql before relying on
 * the toggle. The SQL still belongs first: the guard is the safety net.
 */

export const PELICAN_USABLE_AS_FLOOR_MIGRATION_MESSAGE =
  "pelican_products.usableAsFloor is missing. Run docs/sql/0306_pelican_mosaic_usable_as_floor.tidb.sql before saving Floor use.";

export const PELICAN_USABLE_AS_FLOOR_PRESENT_TTL_MS = 5 * 60 * 1000;
export const PELICAN_USABLE_AS_FLOOR_MISSING_TTL_MS = 30 * 1000;

export class PelicanUsableAsFloorSchemaError extends Error {
  constructor() {
    super(PELICAN_USABLE_AS_FLOOR_MIGRATION_MESSAGE);
    this.name = "PelicanUsableAsFloorSchemaError";
  }
}

export type PelicanUsableAsFloorColumnState = "present" | "missing" | "unknown";

type CacheEntry = { state: Exclude<PelicanUsableAsFloorColumnState, "unknown">; expiresAt: number };

let cache: CacheEntry | null = null;

const USABLE_AS_FLOOR_IDENTIFIER = /(?<!NULL AS )`(?:[A-Za-z0-9_]+`\.)?usableAsFloor`/;

export function resetPelicanUsableAsFloorColumnCache(): void {
  cache = null;
}

export function pelicanUsableAsFloorColumnState(now = Date.now()): PelicanUsableAsFloorColumnState {
  if (!cache || cache.expiresAt <= now) return "unknown";
  return cache.state;
}

export function rememberPelicanUsableAsFloorColumn(present: boolean, now = Date.now()): void {
  cache = {
    state: present ? "present" : "missing",
    expiresAt: now + (present ? PELICAN_USABLE_AS_FLOOR_PRESENT_TTL_MS : PELICAN_USABLE_AS_FLOOR_MISSING_TTL_MS),
  };
}

function field(row: Record<string, unknown>, name: string): string {
  const target = name.toLowerCase().replace(/_/g, "");
  for (const [key, value] of Object.entries(row)) {
    if (key.toLowerCase().replace(/_/g, "") !== target || value == null) continue;
    return String(value);
  }
  return "";
}

function rowsFrom(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) {
    const first = result[0];
    if (Array.isArray(first)) return first as Array<Record<string, unknown>>;
    if (first && typeof first === "object") return result as Array<Record<string, unknown>>;
  }
  return [];
}

/** Null means the probe did not see pelican_products, so the caller should try the real statement. */
export function pelicanUsableAsFloorStateFromProbe(rows: Array<Record<string, unknown>>): PelicanUsableAsFloorColumnState {
  let sawId = false;
  let sawFlag = false;
  for (const row of rows) {
    const name = field(row, "columnName").toLowerCase();
    if (name === "id") sawId = true;
    if (name === "usableasfloor") sawFlag = true;
  }
  if (!sawId) return "unknown";
  return sawFlag ? "present" : "missing";
}

export function sqlMentionsUsableAsFloorColumn(sqlText: string): boolean {
  return USABLE_AS_FLOOR_IDENTIFIER.test(sqlText);
}

/** Keeps the selected column position and yields NULL, which Drizzle maps to null. */
export function rewriteSelectWithoutUsableAsFloor(sqlText: string): string {
  return sqlText.replace(/(?<!NULL AS )`(?:[A-Za-z0-9_]+`\.)?usableAsFloor`/g, "NULL AS `usableAsFloor`");
}

/**
 * Persist the flag only when the column can be written. A missing column
 * cannot store either choice; the shop then keeps using the description phrase.
 */
export function usableAsFloorColumnWrite(
  columnState: PelicanUsableAsFloorColumnState,
  requested: boolean | undefined,
): { usableAsFloor?: boolean } | { error: string } {
  if (requested == null) return {};
  if (columnState === "missing") return { error: PELICAN_USABLE_AS_FLOOR_MIGRATION_MESSAGE };
  return { usableAsFloor: requested };
}

type SchemaErrorRow = { code?: unknown; errno?: unknown; message?: unknown; sqlMessage?: unknown; cause?: unknown };

function schemaErrorRows(error: unknown): SchemaErrorRow[] {
  const rows: SchemaErrorRow[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current != null && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    rows.push(current as SchemaErrorRow);
    current = (current as SchemaErrorRow).cause;
  }
  if (typeof error === "string") rows.push({ message: error });
  return rows;
}

export function isMissingUsableAsFloorColumn(error: unknown): boolean {
  if (error instanceof PelicanUsableAsFloorSchemaError) return true;
  for (const row of schemaErrorRows(error)) {
    const errno = typeof row.errno === "number" ? row.errno : typeof row.errno === "string" && /^\d+$/.test(row.errno) ? Number(row.errno) : null;
    const codeMatches = row.code === "ER_BAD_FIELD_ERROR" || errno === 1054;
    const text = [row.message, row.sqlMessage].filter((part): part is string => typeof part === "string").join(" ");
    const textMatches = /unknown column|ER_BAD_FIELD_ERROR|no such column/i.test(text);
    if ((codeMatches || textMatches) && /usableAsFloor/i.test(text)) return true;
  }
  return false;
}

export async function runWithPelicanUsableAsFloorFallback<T>(
  sqlText: string,
  run: (sqlText: string) => Promise<T>,
  now = Date.now(),
): Promise<T> {
  const mentions = sqlMentionsUsableAsFloorColumn(sqlText);
  const select = /^\s*(select|with)\b/i.test(sqlText);
  if (mentions && pelicanUsableAsFloorColumnState(now) === "missing") {
    if (select) return run(rewriteSelectWithoutUsableAsFloor(sqlText));
    throw new PelicanUsableAsFloorSchemaError();
  }
  try {
    const result = await run(sqlText);
    if (mentions && select) rememberPelicanUsableAsFloorColumn(true, now);
    return result;
  } catch (error) {
    if (!isMissingUsableAsFloorColumn(error)) throw error;
    rememberPelicanUsableAsFloorColumn(false, now);
    if (select) {
      const rewritten = rewriteSelectWithoutUsableAsFloor(sqlText);
      if (rewritten !== sqlText) return run(rewritten);
    }
    throw new PelicanUsableAsFloorSchemaError();
  }
}

const wrappedClients = new WeakSet<object>();

function sqlTextOf(sql: unknown): string {
  if (typeof sql === "string") return sql;
  if (sql && typeof sql === "object" && "sql" in sql && typeof (sql as { sql?: unknown }).sql === "string") {
    return (sql as { sql: string }).sql;
  }
  return "";
}

function withSql(sql: unknown, next: string): unknown {
  if (typeof sql === "string") return next;
  if (sql && typeof sql === "object") return { ...(sql as Record<string, unknown>), sql: next };
  return next;
}

/**
 * Drizzle opens the callback mysql2 pool and every promise wrapper calls back
 * into it, including transactions and direct `$client.promise()` reads.
 */
export function installMysqlPoolUsableAsFloorGuard(pool: {
  query: (...args: any[]) => any;
  execute?: (...args: any[]) => any;
  getConnection?: (...args: any[]) => any;
}): void {
  if (wrappedClients.has(pool)) return;
  wrappedClients.add(pool);
  wrapCallbackQuery(pool, "query");
  wrapCallbackQuery(pool, "execute");
  if (typeof pool.getConnection !== "function") return;
  const originalGetConnection = pool.getConnection.bind(pool);
  pool.getConnection = (callback?: (err: unknown, connection?: any) => void) => {
    if (typeof callback !== "function") {
      const result = originalGetConnection(callback);
      if (result && typeof (result as Promise<unknown>).then === "function") {
        return (result as Promise<any>).then((connection) => {
          if (connection) installMysqlPoolUsableAsFloorGuard(connection);
          return connection;
        });
      }
      return result;
    }
    return originalGetConnection((err: unknown, connection?: any) => {
      if (connection) installMysqlPoolUsableAsFloorGuard(connection);
      callback(err, connection);
    });
  };
}

function wrapCallbackQuery(target: { query?: (...args: any[]) => any; execute?: (...args: any[]) => any }, method: "query" | "execute"): void {
  const original = target[method];
  if (typeof original !== "function") return;
  const bound = original.bind(target);
  target[method] = (sql: unknown, values?: unknown, callback?: unknown) => {
    let params = values;
    let done = callback;
    if (typeof values === "function") {
      done = values;
      params = undefined;
    }
    if (typeof done !== "function") {
      return runWithPelicanUsableAsFloorFallback(sqlTextOf(sql), (next) => {
        const rewritten = withSql(sql, next);
        return params === undefined ? bound(rewritten) : bound(rewritten, params);
      });
    }
    const finish = done as (err: unknown, rows?: unknown, fields?: unknown) => void;
    const run = (next: string) => new Promise((resolve, reject) => {
      const onDone = (err: unknown, rows?: unknown, fields?: unknown) => {
        if (err) reject(err);
        else resolve([rows, fields]);
      };
      if (params !== undefined) bound(withSql(sql, next), params, onDone);
      else bound(withSql(sql, next), onDone);
    });
    runWithPelicanUsableAsFloorFallback(sqlTextOf(sql), run).then(
      (result) => {
        const [rows, fields] = result as [unknown, unknown];
        finish(null, rows, fields);
      },
      (err) => finish(err),
    );
  };
}

const COLUMN_PROBE = "SELECT COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pelican_products' AND COLUMN_NAME IN ('id', 'usableAsFloor')";

export async function primePelicanUsableAsFloorColumn(client: { query: (sql: string) => Promise<unknown> }, now = Date.now()): Promise<void> {
  if (pelicanUsableAsFloorColumnState(now) !== "unknown") return;
  try {
    const state = pelicanUsableAsFloorStateFromProbe(rowsFrom(await client.query(COLUMN_PROBE)));
    if (state === "present" || state === "missing") rememberPelicanUsableAsFloorColumn(state === "present", now);
  } catch {
    // The next catalog read still falls back if the column is missing.
  }
}
