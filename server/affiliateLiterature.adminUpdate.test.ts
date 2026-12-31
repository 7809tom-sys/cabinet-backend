import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const { getDbMock, putMock } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  putMock: vi.fn(async (key: string) => ({ key, url: `/manus-storage/${key}` })),
}));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./storage", () => ({
  storagePut: putMock,
  storageGetSignedUrl: vi.fn(async (key: string) => `https://signed.example/${key}`),
}));

import { affiliateLiteratureRouter } from "./routers/affiliateLiterature";
import { resetAffiliateLiteratureSchemaCache } from "./lib/affiliateLiteratureSchema";
import { LIBRARY_CATEGORIES } from "@shared/libraryVisibility";

const admin = { id: 1, email: "tom@example.com", role: "admin", name: "Tom" };
const nonAdmin = { id: 9, email: "person@example.com", role: "user", name: "Person" };

function caller(user: { id: number; role: string } | null) {
  return affiliateLiteratureRouter.createCaller({ user } as never);
}

const libraryRow = {
  id: 7,
  title: "Spring spot",
  description: "Thirty second cut.",
  category: "Marketing",
  filename: "spring-spot.mp4",
  fileKey: "library-documents/1700000000000_spring-spot.mp4",
  url: "/manus-storage/library-documents/1700000000000_spring-spot.mp4",
  mimeType: "video/mp4",
  sizeBytes: 4_200_000,
  isPublished: false,
  sortOrder: 0,
  uploadedBy: 1,
  createdAt: new Date("2026-12-24T18:00:00Z"),
  updatedAt: new Date("2026-12-24T18:00:00Z"),
  visibility: "internal",
  affiliateToggledAt: null,
  affiliateToggledBy: null,
  affiliateToggledByName: null,
};

function listingDb(rows: unknown[] = [libraryRow]) {
  return {
    select: () => ({
      from: () => ({
        orderBy: async () => rows,
      }),
    }),
  };
}

function updatingDb() {
  const writes: Array<Record<string, unknown>> = [];
  getDbMock.mockResolvedValue({
    update: () => ({
      set: (values: Record<string, unknown>) => {
        writes.push(values);
        return { where: async () => undefined };
      },
    }),
  });
  return writes;
}

function uploadingDb() {
  const writes: Array<Record<string, unknown>> = [];
  getDbMock.mockResolvedValue({
    insert: () => ({
      values: async (values: Record<string, unknown>) => {
        writes.push(values);
        return [{ insertId: 18 }];
      },
    }),
  });
  return writes;
}

beforeEach(() => {
  resetAffiliateLiteratureSchemaCache();
  getDbMock.mockReset();
  putMock.mockClear();
});

describe("affiliate literature categories", () => {
  it("stores category as varchar, so Video Ads needs no enum or check-constraint migration", () => {
    const schema = readFileSync(resolve(process.cwd(), "drizzle/schema.ts"), "utf8");
    const tableStart = schema.indexOf('mysqlTable("affiliate_literature"');
    const tableEnd = schema.indexOf("export type AffiliateLiterature", tableStart);
    const literatureTable = schema.slice(tableStart, tableEnd);
    const create = readFileSync(resolve(process.cwd(), "drizzle/0185_slim_luckman.sql"), "utf8");
    expect(literatureTable).toContain('category: varchar("category", { length: 64 })');
    expect(literatureTable).not.toMatch(/mysqlEnum/);
    expect(create).toContain("`category` varchar(64) NOT NULL DEFAULT 'General'");
    expect(create).not.toMatch(/CHECK\s*\(/i);
    expect(LIBRARY_CATEGORIES).toContain("Video Ads");
  });

  it("accepts a Video Ads upload and stores that category", async () => {
    const writes = uploadingDb();
    const result = await caller(admin).adminUpload({
      title: "Holiday spot",
      category: "Video Ads",
      filename: "holiday.mp4",
      mimeType: "video/mp4",
      dataBase64: Buffer.from("ftypisom").toString("base64"),
      inAffiliateLibrary: false,
    });

    expect(result.id).toBe(18);
    expect(writes.at(-1)).toMatchObject({
      title: "Holiday spot",
      category: "Video Ads",
      mimeType: "video/mp4",
      visibility: "internal",
      isPublished: false,
    });
  });

  it("rejects a category that is not on the allowed list", async () => {
    uploadingDb();
    await expect(caller(admin).adminUpload({
      title: "Unknown bucket",
      category: "Ads" as "Video Ads",
      filename: "spot.mp4",
      mimeType: "video/mp4",
      dataBase64: Buffer.from("ftypisom").toString("base64"),
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(putMock).not.toHaveBeenCalled();
  });
});

describe("affiliateLiterature.adminList fields for tabs and search", () => {
  it("returns category, created date, mime type, and size without dropping the other row fields", async () => {
    getDbMock.mockResolvedValue(listingDb());
    const rows = await caller(admin).adminList();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 7,
      title: "Spring spot",
      category: "Marketing",
      mimeType: "video/mp4",
      sizeBytes: 4_200_000,
      createdAt: libraryRow.createdAt,
      filename: "spring-spot.mp4",
      visibility: "internal",
      isPublished: false,
    });
  });
});

describe("affiliateLiterature.adminUpdate", () => {
  it("lets an admin rename a row and change its category to Video Ads", async () => {
    const writes = updatingDb();

    await expect(caller(admin).adminUpdate({
      id: 7,
      title: "Holiday video ad",
      category: "Video Ads",
    })).resolves.toEqual({ id: 7 });

    expect(writes).toEqual([{ title: "Holiday video ad", category: "Video Ads" }]);
    expect(writes[0]).not.toHaveProperty("visibility");
    expect(writes[0]).not.toHaveProperty("isPublished");
    expect(writes[0]).not.toHaveProperty("affiliateToggledAt");
  });

  it("can change only the title, or only the category", async () => {
    const writes = updatingDb();

    await caller(admin).adminUpdate({ id: 7, title: "Renamed spot" });
    await caller(admin).adminUpdate({ id: 7, category: "Video Ads" });

    expect(writes).toEqual([
      { title: "Renamed spot" },
      { category: "Video Ads" },
    ]);
  });

  it("rejects a category that is not allowed and writes nothing", async () => {
    const writes = updatingDb();
    await expect(caller(admin).adminUpdate({
      id: 7,
      category: "Commercials" as "Video Ads",
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(writes).toHaveLength(0);
  });

  it("stays admin-only", async () => {
    const writes = updatingDb();
    await expect(caller(nonAdmin).adminUpdate({ id: 7, title: "Nope" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(caller(null).adminUpdate({ id: 7, category: "Video Ads" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(writes).toHaveLength(0);
    expect(getDbMock).not.toHaveBeenCalled();
  });
});
