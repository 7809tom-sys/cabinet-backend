import { describe, expect, it } from "vitest";
import { armTestDatabase, shouldRunDatabaseTest } from "./testDatabaseGuard";

describe("database tests stay off the live database", () => {
  it("does not run just because DATABASE_URL is set", () => {
    expect(shouldRunDatabaseTest({ DATABASE_URL: "mysql://live.example/cabinet_dealz" } as NodeJS.ProcessEnv)).toBe(false);
    expect(shouldRunDatabaseTest({ TEST_DATABASE_URL: "   ", DATABASE_URL: "mysql://live.example/cabinet_dealz" } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("runs only when TEST_DATABASE_URL is set, and points DATABASE_URL at it", () => {
    const env = {
      DATABASE_URL: "mysql://live.example/cabinet_dealz",
      TEST_DATABASE_URL: " mysql://127.0.0.1/cabinet_test ",
    } as NodeJS.ProcessEnv;
    expect(shouldRunDatabaseTest(env)).toBe(true);
    armTestDatabase(env);
    expect(env.DATABASE_URL).toBe("mysql://127.0.0.1/cabinet_test");
  });
});
