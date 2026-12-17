import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const { getDbMock, accessMock, signedMock, putMock } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  accessMock: vi.fn(),
  signedMock: vi.fn(async (key: string, seconds?: number) =>
    seconds === undefined ? `https://signed.example/${key}` : `https://signed.example/${key}?exp=${seconds}`),
  putMock: vi.fn(async (key: string) => ({ key, url: `/manus-storage/${key}` })),
}));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./lib/affiliateAccess", () => ({ resolveAffiliateAccess: accessMock }));
vi.mock("./storage", () => ({
  storagePut: putMock,
  storageGetSignedUrl: signedMock,
}));

import {
  affiliateLiteratureRouter,
  canonicalLiteratureMime,
  LITERATURE_VIDEO_SIGNED_URL_SECONDS,
  literatureSignedUrlSeconds,
} from "./routers/affiliateLiterature";
import { affiliateResourcesRouter } from "./routers/affiliateResources";
import { resetAffiliateLiteratureSchemaCache } from "./lib/affiliateLiteratureSchema";

const MAX_FILE_BYTES = 24 * 1024 * 1024;
const admin = { id: 1, email: "tom@example.com", role: "admin", name: "Tom" };
const affiliateUser = { id: 21, email: "affiliate@example.com", role: "user", name: "Affiliate" };
const affiliateAccess = {
  affiliateId: 3,
  isOwner: true,
  accessCrm: false,
  accessDesigner: false,
  accessMarketing: true,
  teamMemberId: null,
};

function videoRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 30,
    title: "How to place an order",
    description: "A short how-to.",
    category: "Training",
    filename: "how-to.mp4",
    fileKey: "library-documents/1700000000000_how-to.mp4",
    url: "/manus-storage/library-documents/1700000000000_how-to.mp4",
    mimeType: "video/mp4",
    sizeBytes: 22_500_000,
    isPublished: true,
    visibility: "affiliate",
    affiliateToggledAt: new Date(),
    affiliateToggledBy: 1,
    affiliateToggledByName: "Tom",
    sortOrder: 0,
    uploadedBy: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function dbWith(rows: unknown[]) {
  const whereResult = Object.assign(Promise.resolve(rows), {
    orderBy: async () => rows,
    limit: async () => rows,
  });
  return {
    select: () => ({
      from: () => ({
        orderBy: async () => rows,
        where: () => whereResult,
      }),
    }),
  };
}

beforeEach(() => {
  resetAffiliateLiteratureSchemaCache();
  getDbMock.mockReset();
  accessMock.mockReset();
  signedMock.mockClear();
  putMock.mockClear();
});

describe("literature video mime", () => {
  it("stores video/mp4 and ignores codec parameters", () => {
    expect(canonicalLiteratureMime("video/mp4")).toBe("video/mp4");
    expect(canonicalLiteratureMime(" VIDEO/MP4 ; codecs=avc1 ")).toBe("video/mp4");
    expect(canonicalLiteratureMime("video/webm")).toBeNull();
    expect(canonicalLiteratureMime("application/octet-stream")).toBeNull();
    // A blank or generic type is not promoted to video/mp4 from the file name.
    expect(canonicalLiteratureMime("", "how-to.mp4")).toBeNull();
    expect(canonicalLiteratureMime("application/octet-stream", "how-to.mp4")).toBeNull();
    expect(literatureSignedUrlSeconds("video/mp4")).toBe(LITERATURE_VIDEO_SIGNED_URL_SECONDS);
    expect(literatureSignedUrlSeconds("video/mp4;codecs=avc1.42E01E")).toBe(3600);
    expect(literatureSignedUrlSeconds("application/pdf")).toBeUndefined();
  });
});

describe("affiliateLiterature.adminUpload video/mp4", () => {
  function uploadingDb() {
    const writes: Array<Record<string, unknown>> = [];
    getDbMock.mockResolvedValue({
      insert: () => ({
        values: async (values: Record<string, unknown>) => {
          writes.push(values);
          return [{ insertId: 44 }];
        },
      }),
    });
    return writes;
  }

  it("stores an MP4 as video/mp4 in the private library and publishes it when asked", async () => {
    const writes = uploadingDb();
    const bytes = Buffer.from("ftypisom");
    const caller = affiliateLiteratureRouter.createCaller({ user: admin } as never);

    const result = await caller.adminUpload({
      title: "How to place an order",
      description: "22 minute walkthrough",
      category: "Training",
      filename: "How To.mp4",
      mimeType: "video/mp4;codecs=avc1",
      dataBase64: `data:video/mp4;base64,${bytes.toString("base64")}`,
      inAffiliateLibrary: true,
    });

    expect(result).toMatchObject({ id: 44 });
    expect(String(result.url)).toMatch(/^\/manus-storage\/library-documents\//);
    expect(putMock).toHaveBeenCalledTimes(1);
    const [key, body, contentType] = putMock.mock.calls[0] as [string, Buffer, string];
    expect(key).toMatch(/^library-documents\/\d+_How_To\.mp4$/);
    expect(body).toEqual(bytes);
    expect(contentType).toBe("video/mp4");
    expect(writes.at(-1)).toMatchObject({
      mimeType: "video/mp4",
      sizeBytes: bytes.length,
      filename: "How_To.mp4",
      isPublished: true,
      visibility: "affiliate",
    });
  });

  it("accepts a video whose base64 text is longer than 24 MB when the file itself is not", async () => {
    const writes = uploadingDb();
    // Smallest size whose base64 form crosses 24 MB. Comparing the encoded
    // string to the file cap would reject a real 22.5 MB upload.
    const decoded = 18_874_369;
    const encodedLength = Math.ceil(decoded / 3) * 4;
    expect(encodedLength).toBeGreaterThan(MAX_FILE_BYTES);
    expect(decoded).toBeLessThanOrEqual(MAX_FILE_BYTES);
    const caller = affiliateLiteratureRouter.createCaller({ user: admin } as never);

    await caller.adminUpload({
      title: "How to",
      filename: "how-to.mp4",
      mimeType: "video/mp4",
      dataBase64: Buffer.alloc(decoded, 1).toString("base64"),
      inAffiliateLibrary: false,
    });

    const [, body, contentType] = putMock.mock.calls[0] as [string, Buffer, string];
    expect(body.length).toBe(decoded);
    expect(contentType).toBe("video/mp4");
    expect(writes.at(-1)).toMatchObject({ mimeType: "video/mp4", sizeBytes: decoded, isPublished: false, visibility: "internal" });
  }, 20_000);

  it("rejects a decoded file over 24 MB and does not store it", async () => {
    uploadingDb();
    const caller = affiliateLiteratureRouter.createCaller({ user: admin } as never);
    await expect(caller.adminUpload({
      title: "Too big",
      filename: "how-to.mp4",
      mimeType: "video/mp4",
      dataBase64: Buffer.alloc(MAX_FILE_BYTES + 1, 2).toString("base64"),
      inAffiliateLibrary: true,
    })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Literature file must be between 1 byte and 24 MB.",
    });
    expect(putMock).not.toHaveBeenCalled();
  }, 20_000);

  it("rejects a video type other than MP4", async () => {
    uploadingDb();
    const caller = affiliateLiteratureRouter.createCaller({ user: admin } as never);
    await expect(caller.adminUpload({
      title: "WebM",
      filename: "how-to.webm",
      mimeType: "video/webm",
      dataBase64: Buffer.from("webm").toString("base64"),
    })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Supported files: PDF, DOCX, XLSX, PPTX, TXT, MP4, PNG, JPEG, or WebP.",
    });
    expect(putMock).not.toHaveBeenCalled();
  });
});

describe("playing a published MP4", () => {
  it("returns a one-hour signed URL typed video/mp4 and not the private path", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    const row = videoRow();
    getDbMock.mockResolvedValue(dbWith([row]));
    const caller = affiliateResourcesRouter.createCaller({ user: affiliateUser } as never);

    const listed = await caller.publishedLiterature();
    expect(listed).toEqual([{
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      mimeType: "video/mp4",
      filename: "how-to.mp4",
    }]);

    const file = await caller.signedLiterature({ id: row.id });
    expect(file).toEqual({
      url: `https://signed.example/${row.fileKey}?exp=${LITERATURE_VIDEO_SIGNED_URL_SECONDS}`,
      filename: "how-to.mp4",
      mimeType: "video/mp4",
    });
    expect(signedMock).toHaveBeenCalledWith(row.fileKey, 3600);
    expect(file.url).not.toContain("/manus-storage/");
  });

  it("signs an admin preview of the same video for one hour", async () => {
    const row = videoRow({ visibility: "internal", isPublished: false });
    getDbMock.mockResolvedValue(dbWith([row]));
    const caller = affiliateResourcesRouter.createCaller({ user: admin } as never);

    const file = await caller.adminSignedFile({ id: row.id });
    expect(file.mimeType).toBe("video/mp4");
    expect(signedMock).toHaveBeenCalledWith(row.fileKey, 3600);
  });

  it("does not sign an internal video for an affiliate", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue(dbWith([videoRow({ visibility: "internal", isPublished: false })]));
    const caller = affiliateResourcesRouter.createCaller({ user: affiliateUser } as never);
    await expect(caller.signedLiterature({ id: 30 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(signedMock).not.toHaveBeenCalled();
  });

  it("does not sign a library row whose key is outside the private prefix", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue(dbWith([videoRow({ fileKey: "affiliate-resources/files/how-to.mp4" })]));
    const caller = affiliateResourcesRouter.createCaller({ user: affiliateUser } as never);
    await expect(caller.signedLiterature({ id: 30 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(signedMock).not.toHaveBeenCalled();
  });
});

describe("JSON body limit for a base64 upload", () => {
  function start(limit: string): Promise<{ server: Server; baseUrl: string }> {
    const app = express();
    app.use(express.json({ limit }));
    app.post("/upload", (req, res) => {
      const data = req.body?.dataBase64;
      res.json({ chars: typeof data === "string" ? data.length : 0 });
    });
    return new Promise((resolve) => {
      const server = app.listen(0, () => {
        const addr = server.address();
        resolve({ server, baseUrl: `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}` });
      });
    });
  }

  it("accepts a ~32 MB JSON body at the server limit and rejects it at 32mb", async () => {
    const indexSource = readFileSync(resolve(process.cwd(), "server/_core/index.ts"), "utf8");
    const limit = /express\.json\(\{\s*limit:\s*"(\d+mb)"\s*\}\)/.exec(indexSource)?.[1];
    expect(limit).toBe("50mb");
    // A 24 MB file encodes to exactly 32 MB of base64. The JSON wrapper is extra.
    const dataBase64 = "A".repeat(32 * 1024 * 1024);
    const body = JSON.stringify({ dataBase64 });
    const headers = { "content-type": "application/json" };

    const allowed = await start(limit!);
    const rejected = await start("32mb");
    try {
      const ok = await fetch(`${allowed.baseUrl}/upload`, { method: "POST", headers, body });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ chars: dataBase64.length });

      const tooBig = await fetch(`${rejected.baseUrl}/upload`, { method: "POST", headers, body });
      expect(tooBig.status).toBe(413);
    } finally {
      allowed.server.close();
      rejected.server.close();
    }
  }, 20_000);
});

describe("video bytes stay off the public storage proxy", () => {
  it("still refuses the library prefix, which does not implement range requests", () => {
    const proxy = readFileSync(resolve(process.cwd(), "server/_core/storageProxy.ts"), "utf8");
    const storage = readFileSync(resolve(process.cwd(), "server/storage.ts"), "utf8");
    expect(proxy).toContain("key.startsWith(LIBRARY_DOCUMENT_FILE_PREFIX)");
    expect(proxy).toContain("not available at a public address");
    // The signed URL is what plays. Upload persists the Content-Type Supabase serves back.
    expect(storage).toContain('"Content-Type": contentType');
    expect(storage).toContain("object/sign/");
  });
});
