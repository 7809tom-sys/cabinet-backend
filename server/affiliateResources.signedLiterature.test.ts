import { beforeEach, describe, expect, it, vi } from "vitest";

const { getDbMock, accessMock, signedMock } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  accessMock: vi.fn(),
  signedMock: vi.fn(async (key: string) => `https://signed.example/${key}`),
}));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./lib/affiliateAccess", () => ({ resolveAffiliateAccess: accessMock }));
vi.mock("./storage", () => ({
  storagePut: vi.fn(),
  storageGetSignedUrl: signedMock,
}));

import { affiliateResourcesRouter } from "./routers/affiliateResources";

/**
 * Affiliates could never open a published library document: the Marketing Hub
 * linked the stored `/manus-storage/library-documents/...` path, which the
 * public storage proxy refuses with 403. `signedLiterature` returns a
 * short-lived signed link instead, but only for a document an admin put in the
 * affiliate library (visibility "affiliate" AND published).
 */
function document(overrides: Record<string, unknown>) {
  return {
    id: 11,
    title: "Showroom guide",
    description: "How to present the showroom.",
    category: "Sales",
    filename: "showroom-guide.pdf",
    fileKey: "library-documents/affiliate/showroom-guide.pdf",
    url: "/manus-storage/library-documents/affiliate/showroom-guide.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    isPublished: true,
    visibility: "affiliate",
    affiliateToggledAt: null,
    affiliateToggledBy: null,
    affiliateToggledByName: null,
    sortOrder: 1,
    uploadedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

const publishedAffiliateDoc = document({});
const internalDoc = document({ id: 12, visibility: "internal", isPublished: true, fileKey: "library-documents/internal/strategy.pdf" });
const unpublishedDoc = document({ id: 13, visibility: "affiliate", isPublished: false, fileKey: "library-documents/affiliate/draft.pdf" });
const unknownVisibilityDoc = document({ id: 14, visibility: "public", isPublished: true });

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

const affiliateUser = { id: 21, email: "affiliate@example.com", role: "user" };
const plainUser = { id: 22, email: "person@example.com", role: "user" };
const admin = { id: 1, email: "admin@example.com", role: "admin" };
const affiliateAccess = {
  affiliateId: 3,
  isOwner: true,
  accessCrm: true,
  accessDesigner: true,
  accessMarketing: true,
  teamMemberId: null,
};

const caller = (user: unknown) => affiliateResourcesRouter.createCaller({ user } as never);
const NOT_AVAILABLE = { code: "NOT_FOUND", message: "That document is not available." };

describe("affiliateResources.signedLiterature", () => {
  beforeEach(() => {
    signedMock.mockClear();
    accessMock.mockReset();
    getDbMock.mockReset();
  });

  it("gives an affiliate a signed link for a published affiliate-library document", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue(dbWith([publishedAffiliateDoc]));

    await expect(caller(affiliateUser).signedLiterature({ id: 11 })).resolves.toEqual({
      url: "https://signed.example/library-documents/affiliate/showroom-guide.pdf",
      filename: "showroom-guide.pdf",
      mimeType: "application/pdf",
    });
    expect(signedMock).toHaveBeenCalledWith("library-documents/affiliate/showroom-guide.pdf");
  });

  it("refuses an internal document, even to an affiliate who guesses its id", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue(dbWith([internalDoc]));
    await expect(caller(affiliateUser).signedLiterature({ id: 12 })).rejects.toMatchObject(NOT_AVAILABLE);
    expect(signedMock).not.toHaveBeenCalled();
  });

  it("refuses an unpublished document", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue(dbWith([unpublishedDoc]));
    await expect(caller(affiliateUser).signedLiterature({ id: 13 })).rejects.toMatchObject(NOT_AVAILABLE);
    expect(signedMock).not.toHaveBeenCalled();
  });

  it("treats an unknown visibility value as internal", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue(dbWith([unknownVisibilityDoc]));
    await expect(caller(affiliateUser).signedLiterature({ id: 14 })).rejects.toMatchObject(NOT_AVAILABLE);
  });

  it("refuses a missing id", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue(dbWith([]));
    await expect(caller(affiliateUser).signedLiterature({ id: 999 })).rejects.toMatchObject(NOT_AVAILABLE);
  });

  it("rejects a signed-in user who is neither an affiliate nor an admin", async () => {
    accessMock.mockResolvedValue(null);
    getDbMock.mockResolvedValue(dbWith([publishedAffiliateDoc]));
    await expect(caller(plainUser).signedLiterature({ id: 11 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(signedMock).not.toHaveBeenCalled();
  });

  it("rejects a signed-out visitor", async () => {
    getDbMock.mockResolvedValue(dbWith([publishedAffiliateDoc]));
    await expect(caller(null).signedLiterature({ id: 11 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(signedMock).not.toHaveBeenCalled();
  });

  it("applies the same rule to an admin (admins open internal documents with adminSignedFile)", async () => {
    getDbMock.mockResolvedValue(dbWith([internalDoc]));
    await expect(caller(admin).signedLiterature({ id: 12 })).rejects.toMatchObject(NOT_AVAILABLE);
  });
});

describe("affiliateResources.publishedLiterature", () => {
  it("does not send the stored private-bucket path to affiliates", async () => {
    accessMock.mockResolvedValue(affiliateAccess);
    getDbMock.mockResolvedValue({
      select: () => ({
        from: () => ({
          where: () => ({ orderBy: async () => [publishedAffiliateDoc] }),
        }),
      }),
    });
    const rows = await caller(affiliateUser).publishedLiterature();
    expect(rows).toEqual([{
      id: 11,
      title: "Showroom guide",
      description: "How to present the showroom.",
      category: "Sales",
      mimeType: "application/pdf",
      filename: "showroom-guide.pdf",
    }]);
    expect(JSON.stringify(rows)).not.toContain("manus-storage");
  });
});
