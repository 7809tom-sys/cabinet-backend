import { beforeEach, describe, expect, it, vi } from "vitest";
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
vi.mock("./storage", async () => {
  const actual = await vi.importActual<typeof import("./storage")>("./storage");
  return {
    ...actual,
    storagePut: putMock,
    storageGetSignedUrl: signedMock,
  };
});

import {
  affiliateLiteratureRouter,
  canonicalLiteratureMime,
  literatureSignedUrlSeconds,
} from "./routers/affiliateLiterature";
import { affiliateResourcesRouter } from "./routers/affiliateResources";
import { resetAffiliateLiteratureSchemaCache } from "./lib/affiliateLiteratureSchema";
import { PRIVATE_BUCKET, bucketForKey } from "./storage";

const UNSUPPORTED = "Supported files: PDF, DOCX, XLSX, PPTX, TXT, MP4, PNG, JPEG, or WebP.";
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

function imageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 31,
    title: "Showroom photo",
    description: "A printed-material image.",
    category: "Marketing",
    filename: "showroom.png",
    fileKey: "library-documents/1700000000000_showroom.png",
    url: "/manus-storage/library-documents/1700000000000_showroom.png",
    mimeType: "image/png",
    sizeBytes: 1200,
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

describe("literature image mime", () => {
  it("stores png, jpeg, and webp, and folds image/jpg to image/jpeg", () => {
    expect(canonicalLiteratureMime("image/png")).toBe("image/png");
    expect(canonicalLiteratureMime(" IMAGE/JPEG ; charset=binary ")).toBe("image/jpeg");
    expect(canonicalLiteratureMime("image/jpg")).toBe("image/jpeg");
    expect(canonicalLiteratureMime("image/jpg; charset=binary")).toBe("image/jpeg");
    expect(canonicalLiteratureMime("image/webp")).toBe("image/webp");
    expect(literatureSignedUrlSeconds("image/png")).toBeUndefined();
    expect(literatureSignedUrlSeconds("image/jpeg")).toBeUndefined();
    expect(literatureSignedUrlSeconds("image/webp")).toBeUndefined();
    expect(literatureSignedUrlSeconds("image/jpg")).toBeUndefined();
  });

  it("reads a blank or generic type from a png, jpg, jpeg, or webp name", () => {
    expect(canonicalLiteratureMime("", "photo.png")).toBe("image/png");
    expect(canonicalLiteratureMime("", "Photo.JPG")).toBe("image/jpeg");
    expect(canonicalLiteratureMime("   ", "scan.jpeg")).toBe("image/jpeg");
    expect(canonicalLiteratureMime("application/octet-stream", "card.webp")).toBe("image/webp");
    expect(canonicalLiteratureMime("application/octet-stream; charset=binary", "folder/card.PNG")).toBe("image/png");
  });

  it("does not let a filename promote a type that is not an image", () => {
    expect(canonicalLiteratureMime("image/svg+xml", "diagram.png")).toBeNull();
    expect(canonicalLiteratureMime("text/html", "page.png")).toBeNull();
    expect(canonicalLiteratureMime("application/x-msdownload", "photo.exe")).toBeNull();
    expect(canonicalLiteratureMime("", "diagram.svg")).toBeNull();
    expect(canonicalLiteratureMime("", "page.html")).toBeNull();
    expect(canonicalLiteratureMime("", "setup.exe")).toBeNull();
    expect(canonicalLiteratureMime("application/octet-stream", "setup.exe")).toBeNull();
    expect(canonicalLiteratureMime("", "how-to.mp4")).toBeNull();
  });
});

describe("affiliateLiterature.adminUpload images", () => {
  function uploadingDb() {
    const writes: Array<Record<string, unknown>> = [];
    getDbMock.mockResolvedValue({
      insert: () => ({
        values: async (values: Record<string, unknown>) => {
          writes.push(values);
          return [{ insertId: 51 }];
        },
      }),
    });
    return writes;
  }

  async function upload(input: {
    title: string;
    filename: string;
    mimeType: string;
    bytes?: Buffer;
    inAffiliateLibrary?: boolean;
  }) {
    const caller = affiliateLiteratureRouter.createCaller({ user: admin } as never);
    return caller.adminUpload({
      title: input.title,
      filename: input.filename,
      mimeType: input.mimeType,
      dataBase64: (input.bytes ?? Buffer.from("image-bytes")).toString("base64"),
      inAffiliateLibrary: input.inAffiliateLibrary ?? false,
    });
  }

  it("stores a PNG as image/png in the private library and keeps it internal by default", async () => {
    const writes = uploadingDb();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const result = await upload({ title: "Showroom photo", filename: "Showroom.PNG", mimeType: "image/png", bytes });

    expect(result).toMatchObject({ id: 51 });
    expect(String(result.url)).toMatch(/^\/manus-storage\/library-documents\//);
    const [key, body, contentType] = putMock.mock.calls[0] as [string, Buffer, string];
    expect(key).toMatch(/^library-documents\/\d+_Showroom\.PNG$/);
    expect(bucketForKey(key)).toBe(PRIVATE_BUCKET);
    expect(body).toEqual(bytes);
    expect(contentType).toBe("image/png");
    expect(writes.at(-1)).toMatchObject({
      mimeType: "image/png",
      filename: "Showroom.PNG",
      sizeBytes: bytes.length,
      isPublished: false,
      visibility: "internal",
    });
  });

  it("stores image/jpg as image/jpeg and publishes it when the affiliate library is on", async () => {
    const writes = uploadingDb();
    await upload({
      title: "Door sample",
      filename: "door.jpg",
      mimeType: "image/jpg",
      inAffiliateLibrary: true,
    });

    const [key, , contentType] = putMock.mock.calls[0] as [string, Buffer, string];
    expect(key).toMatch(/^library-documents\/\d+_door\.jpg$/);
    expect(contentType).toBe("image/jpeg");
    expect(writes.at(-1)).toMatchObject({
      mimeType: "image/jpeg",
      isPublished: true,
      visibility: "affiliate",
    });
  });

  it("stores a .jpeg file whose browser sent no type as image/jpeg", async () => {
    const writes = uploadingDb();
    await upload({ title: "Finish", filename: "finish.jpeg", mimeType: "" });
    const [, , contentType] = putMock.mock.calls[0] as [string, Buffer, string];
    expect(contentType).toBe("image/jpeg");
    expect(writes.at(-1)).toMatchObject({ mimeType: "image/jpeg", visibility: "internal", isPublished: false });
  });

  it("stores a WebP, including a generic binary type, as image/webp", async () => {
    const writes = uploadingDb();
    await upload({
      title: "Swatch",
      filename: "swatch.webp",
      mimeType: "image/webp;charset=binary",
    });
    expect((putMock.mock.calls[0] as [string, Buffer, string])[2]).toBe("image/webp");

    putMock.mockClear();
    await upload({
      title: "Swatch two",
      filename: "swatch-two.webp",
      mimeType: "application/octet-stream",
    });
    expect((putMock.mock.calls[0] as [string, Buffer, string])[2]).toBe("image/webp");
    expect(writes.at(-1)).toMatchObject({ mimeType: "image/webp" });
  });

  it.each([
    ["SVG", "diagram.svg", "image/svg+xml"],
    ["HTML", "page.html", "text/html"],
    ["EXE", "setup.exe", "application/x-msdownload"],
    ["SVG named as a png", "photo.png", "image/svg+xml"],
    ["HTML with a blank type", "page.html", ""],
    ["EXE with a generic type", "setup.exe", "application/octet-stream"],
  ])("rejects %s and does not store it", async (_label, filename, mimeType) => {
    uploadingDb();
    const caller = affiliateLiteratureRouter.createCaller({ user: admin } as never);
    await expect(caller.adminUpload({
      title: "Blocked",
      filename,
      mimeType,
      dataBase64: Buffer.from("not-an-image").toString("base64"),
    })).rejects.toMatchObject({ code: "BAD_REQUEST", message: UNSUPPORTED });
    expect(putMock).not.toHaveBeenCalled();
  });
});

describe("opening a library image", () => {
  it("returns a short-lived signed URL typed image/png and not the private path", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    const row = imageRow();
    getDbMock.mockResolvedValue(dbWith([row]));
    const caller = affiliateResourcesRouter.createCaller({ user: affiliateUser } as never);

    const file = await caller.signedLiterature({ id: row.id });
    expect(file).toEqual({
      url: `https://signed.example/${row.fileKey}`,
      filename: "showroom.png",
      mimeType: "image/png",
    });
    expect(signedMock).toHaveBeenCalledTimes(1);
    expect(signedMock).toHaveBeenCalledWith(row.fileKey);
    expect(file.url).not.toContain("exp=3600");
    expect(file.url).not.toContain("/manus-storage/");
  });

  it("signs a JPEG and a WebP with the stored content type and the default lifetime", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    const caller = affiliateResourcesRouter.createCaller({ user: affiliateUser } as never);

    getDbMock.mockResolvedValue(dbWith([imageRow({
      id: 32,
      filename: "door.jpg",
      fileKey: "library-documents/door.jpg",
      mimeType: "image/jpeg",
    })]));
    await expect(caller.signedLiterature({ id: 32 })).resolves.toMatchObject({ mimeType: "image/jpeg" });
    expect(signedMock).toHaveBeenLastCalledWith("library-documents/door.jpg");

    getDbMock.mockResolvedValue(dbWith([imageRow({
      id: 33,
      filename: "swatch.webp",
      fileKey: "library-documents/swatch.webp",
      mimeType: "image/webp",
    })]));
    await expect(caller.signedLiterature({ id: 33 })).resolves.toMatchObject({ mimeType: "image/webp" });
    expect(signedMock).toHaveBeenLastCalledWith("library-documents/swatch.webp");
  });

  it("signs an admin preview of an internal image without making it public", async () => {
    const row = imageRow({ visibility: "internal", isPublished: false, mimeType: "image/jpeg", filename: "internal.jpg" });
    getDbMock.mockResolvedValue(dbWith([row]));
    const caller = affiliateResourcesRouter.createCaller({ user: admin } as never);

    const file = await caller.adminSignedFile({ id: row.id });
    expect(file.mimeType).toBe("image/jpeg");
    expect(signedMock).toHaveBeenCalledWith(row.fileKey);
    expect(file.url).not.toContain("/manus-storage/");
  });

  it("does not sign an internal image for an affiliate", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue(dbWith([imageRow({ visibility: "internal", isPublished: false })]));
    const caller = affiliateResourcesRouter.createCaller({ user: affiliateUser } as never);
    await expect(caller.signedLiterature({ id: 31 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(signedMock).not.toHaveBeenCalled();
  });

  it("keeps library images off the public storage proxy", () => {
    const proxy = readFileSync(resolve(process.cwd(), "server/_core/storageProxy.ts"), "utf8");
    const storage = readFileSync(resolve(process.cwd(), "server/storage.ts"), "utf8");
    expect(storage).toContain('"library-documents/"');
    expect(bucketForKey("library-documents/showroom.png")).toBe(PRIVATE_BUCKET);
    expect(proxy).toContain("key.startsWith(LIBRARY_DOCUMENT_FILE_PREFIX)");
    expect(proxy).toContain("not available at a public address");
  });
});
