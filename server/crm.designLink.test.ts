import { describe, it, expect } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { affiliates, crmDeals, crmActivities, crmDealDesigns, kitchenDesigns } from "../drizzle/schema";
import { eq } from "drizzle-orm";

function adminCtx(): TrpcContext {
  return {
    user: { id: 999101, openId: "test-admin-dl", name: "Test Admin DL", email: "admin-dl-test@example.com", role: "admin" },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
  } as unknown as TrpcContext;
}

async function cleanup(dealId: number, designIds: number[]) {
  const db = await getDb();
  if (!db) return;
  await db.delete(crmDealDesigns).where(eq(crmDealDesigns.dealId, dealId));
  await db.delete(crmActivities).where(eq(crmActivities.dealId, dealId));
  await db.delete(crmDeals).where(eq(crmDeals.id, dealId));
  for (const id of designIds) {
    await db.delete(kitchenDesigns).where(eq(kitchenDesigns.id, id));
  }
}

describe("crm router — design linking", () => {
  it("links a saved design to a deal, lists it, dedupes, and unlinks", async () => {
    const db = await getDb();
    if (!db) return; // empty DB env — skip
    const caller = appRouter.createCaller(adminCtx());

    // Create a saved design owned by the admin caller.
    const design = await caller.design.save({
      customer: { name: "Test Customer", email: "customer@example.test", phone: "555-010-0199", address: { line1: "100 Test Street", city: "Testville", state: "FL", zip: "34201" } },
name: "Spec Design — CRM Link",
      roomData: { width: 120, depth: 120 },
      placedCabinets: [],
    });
    expect(design.id).toBeGreaterThan(0);

    // Create a house deal.
    const { id: dealId } = await caller.crm.create({
      title: "Deal — Design Link Spec",
      estimatedValue: 5000,
    });

    try {
      // The design shows up as linkable for its owner.
	  const linkable = await caller.crm.linkableDesigns({ dealId });
	  expect(linkable).toEqual(expect.arrayContaining([expect.objectContaining({
	    id: design.id,
	    creatorScope: "owner",
	    creatorStoreName: "Old Guys Cabinetry",
	    designUrl: `/design?load=${design.id}&preview=3d&crmDeal=${dealId}`,
	  })]));

      // Link it.
      const r1 = await caller.crm.linkDesign({ dealId, designId: design.id });
      expect(r1.ok).toBe(true);

      // The deal now reports the linked design with a snapshot name.
      const detail = await caller.crm.deal({ id: dealId });
      const link = detail.linkedDesigns.find((l) => l.designId === design.id);
      expect(link).toBeTruthy();
      expect(link?.designName).toBe("Spec Design — CRM Link");
	  expect(link?.creatorStoreName).toBe("Old Guys Cabinetry");
	  expect(link?.designUrl).toBe(`/design?load=${design.id}&preview=3d&crmDeal=${dealId}`);
	  expect(detail.activities.some((activity) => activity.body === "Saved design linked: Spec Design — CRM Link.")).toBe(true);

      // Linking the same design again is idempotent (no duplicate row).
      const r2 = await caller.crm.linkDesign({ dealId, designId: design.id });
      expect(r2.alreadyLinked).toBe(true);
      const detail2 = await caller.crm.deal({ id: dealId });
      expect(detail2.linkedDesigns.filter((l) => l.designId === design.id).length).toBe(1);

      // Unlink it.
      await caller.crm.unlinkDesign({ dealId, linkId: link!.id });
      const detail3 = await caller.crm.deal({ id: dealId });
      expect(detail3.linkedDesigns.some((l) => l.designId === design.id)).toBe(false);
	  expect(detail3.activities.some((activity) => activity.body === "Saved design unlinked: Spec Design — CRM Link.")).toBe(true);
    } finally {
      await caller.crm.remove({ id: dealId }).catch(() => {});
      await cleanup(dealId, [design.id]);
    }
  });

  it("saves a named design, retrieves it by id, and renames it on re-save (Save as / update)", async () => {
    const db = await getDb();
    if (!db) return;
    const caller = appRouter.createCaller(adminCtx());

    // Save a NAMED design.
    const saved = await caller.design.save({
      customer: { name: "Test Customer", email: "customer@example.test", phone: "555-010-0199", address: { line1: "100 Test Street", city: "Testville", state: "FL", zip: "34201" } },
name: "Lakeview Kitchen v1",
      roomData: { width: 144, depth: 120 },
      placedCabinets: [{ cabinetId: 1, x: 0, y: 0, rotation: 0 }],
      projectName: "Lakeview Remodel",
      roomLabel: "Kitchen",
      roomType: "kitchen",
    });
    expect(saved.id).toBeGreaterThan(0);

    try {
      // Retrievable by id with the stored name + project grouping intact.
      const byId = await caller.design.byId({ id: saved.id });
      expect(byId?.name).toBe("Lakeview Kitchen v1");
      expect(byId?.projectName).toBe("Lakeview Remodel");
      expect(byId?.roomLabel).toBe("Kitchen");

      // Appears in the owner's named list (used by My Designs + CRM linkable).
      const mine = await caller.design.myDesigns();
      expect(mine.some((d) => d.id === saved.id && d.name === "Lakeview Kitchen v1")).toBe(true);

      // Re-saving with the same id renames it (rename / Save over existing).
      await caller.design.save({
        customer: { name: "Test Customer", email: "customer@example.test", phone: "555-010-0199", address: { line1: "100 Test Street", city: "Testville", state: "FL", zip: "34201" } },
id: saved.id,
        name: "Lakeview Kitchen FINAL",
        roomData: { width: 144, depth: 120 },
        placedCabinets: [{ cabinetId: 1, x: 0, y: 0, rotation: 0 }],
      });
      const renamed = await caller.design.byId({ id: saved.id });
      expect(renamed?.name).toBe("Lakeview Kitchen FINAL");
    } finally {
      await cleanup(0, [saved.id]);
    }
  });

  it("rejects linking an affiliate design to a house deal", async () => {
    const db = await getDb();
    if (!db) return;
    const caller = appRouter.createCaller(adminCtx());

	const affiliateInsert = await db.insert(affiliates).values({
	  storeName: "Foreign Design Store",
	  slug: `foreign-design-store-${Date.now()}`,
	  email: "foreign-design-store@example.test",
	  referralCode: `FD${Date.now()}`.slice(-24),
	});
	const affiliateId = (affiliateInsert as unknown as [{ insertId: number }])[0].insertId;

	// A design owned by another affiliate must not cross into a house deal.
    const otherUserId = 999199;
    const ins = await db.insert(kitchenDesigns).values({
      userId: otherUserId,
	  affiliateId,
      name: "Foreign Design",
      roomData: { width: 100, depth: 100 },
      placedCabinets: [],
    });
    const foreignId = (ins as unknown as [{ insertId: number }])[0].insertId;

    const { id: dealId } = await caller.crm.create({ title: "Deal — Foreign Design", estimatedValue: 1 });

    try {
      await expect(caller.crm.linkDesign({ dealId, designId: foreignId })).rejects.toThrow();
    } finally {
      await caller.crm.remove({ id: dealId }).catch(() => {});
      await cleanup(dealId, [foreignId]);
	  await db.delete(affiliates).where(eq(affiliates.id, affiliateId));
    }
  });

  it("creates a secure remote design link that exposes only a read-only latest snapshot", async () => {
    const db = await getDb();
    if (!db) return;
    const caller = appRouter.createCaller(adminCtx());
    const saved = await caller.design.save({
      customer: { name: "Test Customer", email: "customer@example.test", phone: "555-010-0199", address: { line1: "100 Test Street", city: "Testville", state: "FL", zip: "34201" } },
name: "Remote Customer Kitchen",
      roomData: { width: 144, depth: 120 },
      placedCabinets: [{ uid: "remote-sb33", cabinetId: 33, masterCode: "SB-33", x: 0, y: 0, rotation: 0 }],
      selectedStyleId: 101,
      selectedDistributorId: 202,
    });

    try {
      const share = await caller.design.createRemoteShareLink({ designId: saved.id });
      expect(share.token).toContain(".");
      expect(share.token).not.toContain(String(saved.id));

      const publicCaller = appRouter.createCaller({
        user: null,
        req: { protocol: "https", headers: {} } as TrpcContext["req"],
        res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
      } as unknown as TrpcContext);
      const shared = await publicCaller.design.remoteSharedDesign({ token: share.token });
      expect(shared.session.kind).toBe("remote_design");
      expect(shared.design.name).toBe("Remote Customer Kitchen");
      expect(shared.design.placedCabinets).toEqual(expect.arrayContaining([expect.objectContaining({ uid: "remote-sb33" })]));

      await caller.design.save({
        customer: { name: "Test Customer", email: "customer@example.test", phone: "555-010-0199", address: { line1: "100 Test Street", city: "Testville", state: "FL", zip: "34201" } },
id: saved.id,
        name: "Remote Customer Kitchen FINAL",
        roomData: { width: 156, depth: 120 },
        placedCabinets: [{ uid: "remote-sb33", cabinetId: 33, masterCode: "SB-33", x: 0, y: 0, rotation: 0 }],
      });
      const updated = await publicCaller.design.remoteSharedDesign({ token: share.token });
      expect(updated.design.name).toBe("Remote Customer Kitchen FINAL");
      expect(updated.design.roomData).toMatchObject({ width: 156 });
    } finally {
      await cleanup(0, [saved.id]);
    }
  });
});
