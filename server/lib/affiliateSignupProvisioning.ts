/**
 * Provision the store that belongs to a self-serve affiliate signup.
 *
 * The affiliate program is self-serve: a person creates an account from
 * /signin?portal=affiliate and expects their storefront to exist when the
 * dashboard opens. This helper is idempotent. It links an admin-created store
 * with the same email when one already exists, links a store already owned by
 * the account, and only then creates a new storefront row.
 *
 * It deliberately does not grant a paid membership. The store starts active
 * with the same storefront and markup defaults as an admin-created affiliate;
 * membershipStatus keeps its pending database default for the billing flow.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { affiliates, users } from "../../drizzle/schema";
import {
  affiliateReferralCodeCandidates,
  affiliateSlugCandidates,
  canAutoPromoteToAffiliate,
  suggestAffiliateStoreName,
} from "@shared/affiliateAutoStore";
import { affiliateStartingMarkup, reavesWayAffiliateDefaults } from "@shared/affiliateBlueprint";

type Database = NonNullable<Awaited<ReturnType<typeof import("../db").getDb>>>;

export type SignupAffiliateInput = {
  userId: number;
  email: string;
  name?: string | null;
  companyName?: string | null;
  /** The account's role before this call. Admin and distributor are never demoted. */
  role?: string | null;
  /** Current account values, so an already-linked signup writes nothing. */
  currentSignupAffiliateId?: number | null;
  currentCompanyName?: string | null;
};

export type SignupAffiliateResult = {
  affiliateId: number;
  slug: string;
  referralCode: string;
  created: boolean;
  rolePromoted: boolean;
};

async function linkUser(
  db: Database,
  input: SignupAffiliateInput,
  affiliateId: number,
): Promise<boolean> {
  const promoteRole = canAutoPromoteToAffiliate(input.role) && input.role !== "partner";
  const companyName = input.companyName?.trim().slice(0, 200);
  const writeSignupLink = input.currentSignupAffiliateId !== affiliateId;
  const writeCompany = Boolean(companyName && companyName !== (input.currentCompanyName ?? "").trim());
  if (!promoteRole && !writeSignupLink && !writeCompany) return false;
  await db.update(users).set({
    ...(writeSignupLink ? { signupAffiliateId: affiliateId } : {}),
    ...(promoteRole ? { role: "partner" as const } : {}),
    ...(writeCompany ? { companyName } : {}),
  }).where(eq(users.id, input.userId));
  return promoteRole;
}

async function claimExistingStore(
  db: Database,
  input: SignupAffiliateInput,
  store: { id: number; slug: string; referralCode: string; userId: number | null; email?: string | null },
): Promise<SignupAffiliateResult> {
  if (store.userId == null) {
    await db.update(affiliates)
      .set({ userId: input.userId })
      .where(and(eq(affiliates.id, store.id), isNull(affiliates.userId)));
  }
  const rolePromoted = await linkUser(db, input, store.id);
  return {
    affiliateId: store.id,
    slug: store.slug,
    referralCode: store.referralCode,
    created: false,
    rolePromoted,
  };
}

export async function ensureAffiliateStoreForSignup(
  db: Database,
  input: SignupAffiliateInput,
): Promise<SignupAffiliateResult | null> {
  const email = input.email.trim().toLowerCase();
  if (!email) return null;
  if (!canAutoPromoteToAffiliate(input.role)) return null;

  // 1. A store this account already owns.
  const [owned] = await db
    .select({
      id: affiliates.id,
      slug: affiliates.slug,
      referralCode: affiliates.referralCode,
      userId: affiliates.userId,
    })
    .from(affiliates)
    .where(eq(affiliates.userId, input.userId))
    .limit(1);
  if (owned) return claimExistingStore(db, input, owned);

  // 2. An admin-created store that already carries this signup email. The
  //    existing row keeps its slug, branding, and referral code; the account
  //    simply becomes its owner.
  const [byEmail] = await db
    .select({
      id: affiliates.id,
      slug: affiliates.slug,
      referralCode: affiliates.referralCode,
      userId: affiliates.userId,
      email: affiliates.email,
    })
    .from(affiliates)
    .where(sql`lower(${affiliates.email}) = ${email}`)
    .limit(1);
  // Defensive: a driver or mock that cannot evaluate lower() must not hand the
  // account to an unrelated store.
  if (byEmail && (byEmail.email ?? "").trim().toLowerCase() === email) {
    return claimExistingStore(db, input, byEmail);
  }

  // 3. A new store. Names, slugs, and referral codes come from the signup, and
  //    every collision gets a numeric suffix rather than failing the signup.
  const storeName = suggestAffiliateStoreName(input);
  const slugCandidates = affiliateSlugCandidates(storeName);
  let slug: string | null = null;
  for (const candidate of slugCandidates) {
    const [taken] = await db
      .select({ id: affiliates.id })
      .from(affiliates)
      .where(eq(affiliates.slug, candidate))
      .limit(1);
    if (!taken) {
      slug = candidate;
      break;
    }
  }
  if (!slug) {
    const base = slugCandidates[0] ?? "store";
    slug = `${base.slice(0, 52)}-${crypto.randomUUID().slice(0, 6)}`;
  }

  const codeCandidates = affiliateReferralCodeCandidates(storeName);
  let referralCode: string | null = null;
  for (const candidate of codeCandidates) {
    const [taken] = await db
      .select({ id: affiliates.id })
      .from(affiliates)
      .where(eq(affiliates.referralCode, candidate))
      .limit(1);
    if (!taken) {
      referralCode = candidate;
      break;
    }
  }
  if (!referralCode) {
    referralCode = `STORE${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  }

  const blueprint = reavesWayAffiliateDefaults();
  const result = await db.insert(affiliates).values({
    storeName,
    slug,
    contactName: input.name?.trim().slice(0, 256) || null,
    email: input.email.trim(),
    referralCode,
    commissionRate: "0.0500",
    status: "active",
    // The store exists for the dashboard immediately, but it is not public
    // until the membership checkout completes. The membership webhook turns
    // this on (and the owner cannot turn it on early).
    storefrontEnabled: false,
    userId: input.userId,
    template: blueprint.template,
    primaryColor: blueprint.primaryColor,
    accentColor: blueprint.accentColor,
    buttonRadius: blueprint.buttonRadius,
    ...affiliateStartingMarkup(),
  });
  const affiliateId = Number((result as unknown as [{ insertId: number }])[0]?.insertId ?? 0);
  if (!affiliateId) throw new Error("Affiliate store insert did not return an id.");
  const rolePromoted = await linkUser(db, input, affiliateId);
  return { affiliateId, slug, referralCode, created: true, rolePromoted };
}
