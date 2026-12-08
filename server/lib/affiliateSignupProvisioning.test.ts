import { describe, expect, it } from "vitest";
import { affiliates, users } from "../../drizzle/schema";
import { memoryStore, type Row } from "./__testDb";
import { ensureAffiliateStoreForSignup } from "./affiliateSignupProvisioning";

function tables(input?: { affiliates?: Row[]; users?: Row[] }) {
  return new Map<unknown, Row[]>([
    [affiliates, input?.affiliates ?? []],
    [users, input?.users ?? []],
  ]);
}

const owner = {
  id: 41,
  email: "ada@oakandiron.test",
  emailLower: "ada@oakandiron.test",
  name: "Ada Lovelace",
  companyName: null,
  role: "user",
  openId: "email-ada",
};

describe("affiliate signup store provisioning", () => {
  it("creates the affiliate's store and promotes the account to the affiliate role", async () => {
    const store = tables({ users: [{ ...owner }] });
    const db = memoryStore(store) as never;
    const result = await ensureAffiliateStoreForSignup(db, {
      userId: 41,
      email: owner.email,
      name: owner.name,
      companyName: "Oak & Iron Cabinetry",
      role: "user",
    });

    expect(result).toMatchObject({ created: true, rolePromoted: true, slug: "oak-iron-cabinetry" });
    const affiliateRows = store.get(affiliates) ?? [];
    expect(affiliateRows).toHaveLength(1);
    expect(affiliateRows[0]).toMatchObject({
      storeName: "Oak & Iron Cabinetry",
      slug: "oak-iron-cabinetry",
      email: owner.email,
      userId: 41,
      status: "active",
      storefrontEnabled: false,
      commissionRate: "0.0500",
      defaultMarkupBps: 4000,
      hardwareMarkupBps: 4000,
    });
    const userRow = store.get(users)?.find((row) => row.id === 41);
    expect(userRow).toMatchObject({
      role: "partner",
      signupAffiliateId: result?.affiliateId,
      companyName: "Oak & Iron Cabinetry",
    });
  });

  it("links an admin-created store instead of creating a duplicate", async () => {
    const store = tables({
      users: [{ ...owner }],
      affiliates: [{
        id: 9,
        storeName: "Oak & Iron Cabinetry",
        slug: "oak-and-iron",
        email: owner.email,
        referralCode: "OAKANDIRON",
        status: "active",
        storefrontEnabled: true,
        userId: null,
      }],
    });
    const db = memoryStore(store) as never;
    const result = await ensureAffiliateStoreForSignup(db, {
      userId: 41,
      email: owner.email,
      name: owner.name,
      role: "user",
    });

    expect(result).toMatchObject({ affiliateId: 9, created: false, slug: "oak-and-iron", rolePromoted: true });
    expect(store.get(affiliates)).toHaveLength(1);
    expect(store.get(affiliates)?.[0]).toMatchObject({ userId: 41 });
  });

  it("is idempotent for the same account", async () => {
    const store = tables({ users: [{ ...owner }] });
    const db = memoryStore(store) as never;
    const first = await ensureAffiliateStoreForSignup(db, {
      userId: 41,
      email: owner.email,
      name: owner.name,
      role: "user",
    });
    const second = await ensureAffiliateStoreForSignup(db, {
      userId: 41,
      email: owner.email,
      name: owner.name,
      role: "partner",
    });
    expect(second).toMatchObject({ affiliateId: first?.affiliateId, created: false, rolePromoted: false });
    expect(store.get(affiliates)).toHaveLength(1);
  });

  it("suffixes a slug that another store already owns", async () => {
    const store = tables({
      users: [{ ...owner }],
      affiliates: [{
        id: 9,
        storeName: "Oak & Iron Cabinetry",
        slug: "oak-iron-cabinetry",
        email: "someone-else@example.test",
        referralCode: "OAKIRONCABINETRY",
        status: "active",
        storefrontEnabled: true,
        userId: 99,
      }],
    });
    const db = memoryStore(store) as never;
    const result = await ensureAffiliateStoreForSignup(db, {
      userId: 41,
      email: owner.email,
      name: owner.name,
      companyName: "Oak & Iron Cabinetry",
      role: "user",
    });
    expect(result?.slug).toBe("oak-iron-cabinetry-2");
    expect(result?.referralCode).toBe("OAKIRONCABINETRY2");
  });

  it("never turns an administrator into an affiliate", async () => {
    const store = tables({ users: [{ ...owner, role: "admin" }] });
    const db = memoryStore(store) as never;
    const result = await ensureAffiliateStoreForSignup(db, {
      userId: 41,
      email: owner.email,
      name: owner.name,
      role: "admin",
    });
    expect(result).toBeNull();
    expect(store.get(affiliates)).toHaveLength(0);
  });
});
