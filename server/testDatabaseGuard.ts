/**
 * Tests that insert orders, quotes, deals, or designs must not open the live
 * database. They run only when TEST_DATABASE_URL is set, and getDb then uses
 * that URL instead of whatever DATABASE_URL already points at.
 */

export function shouldRunDatabaseTest(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.TEST_DATABASE_URL?.trim());
}

/** Point DATABASE_URL at TEST_DATABASE_URL before the first getDb() call. */
export function armTestDatabase(env: NodeJS.ProcessEnv = process.env): void {
  const url = env.TEST_DATABASE_URL?.trim();
  if (!url) return;
  env.DATABASE_URL = url;
}

/**
 * Open the test database, or throw before any write if this process is already
 * connected somewhere else. Call from beforeAll inside a describe that is
 * skipped when TEST_DATABASE_URL is unset.
 */
export async function openGuardedTestDatabase(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) {
    throw new Error("TEST_DATABASE_URL is not set. This test does not use DATABASE_URL.");
  }
  const { connectedDatabaseUrl, getDb } = await import("./db");
  if (connectedDatabaseUrl() && connectedDatabaseUrl() !== url) {
    throw new Error("Refusing to write: a connection is already open to a database other than TEST_DATABASE_URL");
  }
  process.env.DATABASE_URL = url;
  const db = await getDb();
  if (!db || connectedDatabaseUrl() !== url) {
    throw new Error("Refusing to write: the open database is not TEST_DATABASE_URL");
  }
}
