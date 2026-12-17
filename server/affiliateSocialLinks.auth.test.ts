import { beforeEach, describe, expect, it, vi } from "vitest";

const { getDbMock, accessMock } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  accessMock: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./lib/affiliateAccess", () => ({ resolveAffiliateAccess: accessMock }));

import { affiliateSocialRouter } from "./routers/affiliateSocialLinks";

const updates: Record<string, unknown>[] = [];

function db() {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ id: 4, socialLinks: null, facebookUrl: "https://facebook.com/legacy", instagramUrl: null }],
        }),
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values);
        return { where: async () => undefined };
      },
    }),
  };
}

const user = { id: 9, email: "person@example.com", role: "user" };

describe("affiliate social link edits", () => {
  beforeEach(() => {
    updates.length = 0;
    getDbMock.mockResolvedValue(db());
    accessMock.mockReset();
  });

  it("does not let a non-affiliate read social links", async () => {
    accessMock.mockResolvedValue(null);
    const caller = affiliateSocialRouter.createCaller({ user } as never);
    await expect(caller.get({ affiliateId: 4 })).rejects.toThrow(/Affiliate access required/);
    expect(updates).toHaveLength(0);
  });

  it("does not let a team member without marketing access edit links", async () => {
    accessMock.mockResolvedValue({
      affiliateId: 4,
      isOwner: false,
      accessCrm: true,
      accessDesigner: true,
      accessMarketing: false,
      teamMemberId: 2,
    });
    const caller = affiliateSocialRouter.createCaller({ user } as never);
    await expect(caller.update({
      affiliateId: 4,
      links: [{ platform: "facebook", url: "https://facebook.com/example", enabled: true }],
    })).rejects.toThrow(/marketing access/);
    expect(updates).toHaveLength(0);
  });

  it("lets the owner save profile urls and mirrors facebook without storing a password", async () => {
    accessMock.mockResolvedValue({
      affiliateId: 4,
      isOwner: true,
      accessCrm: true,
      accessDesigner: true,
      accessMarketing: true,
      teamMemberId: null,
    });
    const caller = affiliateSocialRouter.createCaller({ user } as never);
    await expect(caller.update({
      affiliateId: 4,
      links: [{ platform: "instagram", url: "https://instagram.com/example?token=abc", enabled: true }],
    })).rejects.toThrow(/public profile link/);
    const saved = await caller.update({
      affiliateId: 4,
      links: [
        { platform: "facebook", url: "https://facebook.com/example", handle: "@Example", enabled: true },
        { platform: "instagram", url: "https://instagram.com/example", enabled: false },
      ],
    });
    expect(saved.facebookUrl).toBe("https://facebook.com/example");
    expect(saved.instagramUrl).toBeNull();
    expect(JSON.stringify(updates.at(-1))).not.toMatch(/password|token/);
    expect(updates.at(-1)?.socialLinks).toEqual(expect.arrayContaining([
      expect.objectContaining({ platform: "facebook", url: "https://facebook.com/example", handle: "Example" }),
    ]));
  });

  it("normalizes pasted links and rejects private Google dashboards and embed code", async () => {
    accessMock.mockResolvedValue({
      affiliateId: 4,
      isOwner: true,
      accessCrm: true,
      accessDesigner: true,
      accessMarketing: true,
      teamMemberId: null,
    });
    const caller = affiliateSocialRouter.createCaller({ user } as never);
    await expect(caller.update({
      affiliateId: 4,
      links: [{ platform: "google_business", url: "https://business.google.com/locations", enabled: true }],
    })).rejects.toThrow(/Google Maps → Share → Copy link/);
    await expect(caller.update({
      affiliateId: 4,
      links: [{ platform: "facebook", url: "<iframe src=\"https://facebook.com/plugins/page.php\"></iframe>", enabled: true }],
    })).rejects.toThrow(/Custom widget code/);
    await expect(caller.update({
      affiliateId: 4,
      links: [{ platform: "instagram", url: "<script src=\"https://widgets.example/a.js\"></script>", enabled: true }],
    })).rejects.toThrow(/Custom widget code/);

    const saved = await caller.update({
      affiliateId: 4,
      links: [
        { platform: "facebook", url: "fb.me/example", enabled: true },
        { platform: "instagram", url: "@example", enabled: true },
        { platform: "linkedin", url: "lnkd.in/abc123", enabled: true },
        { platform: "yelp", url: "http://yelp.to/abc123", enabled: true },
        { platform: "google_business", url: "share.google/abc123", enabled: true },
        { platform: "tiktok", url: "", handle: "@shop", enabled: true },
        { platform: "custom", label: "Website", url: "example.com/store", enabled: true },
      ],
    });
    expect(saved.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ platform: "facebook", url: "https://fb.me/example" }),
      expect.objectContaining({ platform: "instagram", url: "https://www.instagram.com/example", handle: "example" }),
      expect.objectContaining({ platform: "linkedin", url: "https://lnkd.in/abc123" }),
      expect.objectContaining({ platform: "yelp", url: "https://yelp.to/abc123" }),
      expect.objectContaining({ platform: "google_business", url: "https://share.google/abc123" }),
      expect.objectContaining({ platform: "tiktok", url: "https://www.tiktok.com/@shop", handle: "shop" }),
      expect.objectContaining({ platform: "custom", url: "https://example.com/store", label: "Website" }),
    ]));
    expect(saved.links.every((link) => link.url.startsWith("https://") && link.url.trim().length > 0)).toBe(true);
    expect(JSON.stringify(saved)).not.toMatch(/business\.google\.com|<script|<iframe|password|token/i);
  });
});
