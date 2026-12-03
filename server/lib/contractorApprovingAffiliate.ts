import { eq } from "drizzle-orm";
import { affiliates } from "../../drizzle/schema";
import { getDb } from "../db";
import { loadApprovedContractorClaims } from "./contractorApprovalClaims";
import { approvingAffiliateClaim } from "./contractorAccessPolicy";

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** The one store a contractor is bound to, from the approval that granted access. */
export type ContractorApprovingAffiliate = {
  affiliateId: number;
  storeName: string;
  slug: string;
  referralCode: string;
  status: string;
};

let lookupWarned = false;

/**
 * The store whose approval granted this contractor access. Null for a house
 * approval, an unapproved account, or before the contractor tables exist.
 *
 * The earliest approved request that names a store wins, so a second affiliate
 * approving the contractor later can never move them to a different store.
 */
export async function approvingAffiliateForContractor(
  db: Database,
  contractorUserId: number,
): Promise<ContractorApprovingAffiliate | null> {
  if (!(contractorUserId > 0)) return null;
  try {
    const claims = await loadApprovedContractorClaims(db, { userId: contractorUserId });
    const approval = approvingAffiliateClaim(claims, { userId: contractorUserId });
    if (approval?.affiliateId == null) return null;
    const [store] = await db
      .select({
        id: affiliates.id,
        storeName: affiliates.storeName,
        slug: affiliates.slug,
        referralCode: affiliates.referralCode,
        status: affiliates.status,
      })
      .from(affiliates)
      .where(eq(affiliates.id, approval.affiliateId))
      .limit(1);
    if (!store) return null;
    return {
      affiliateId: store.id,
      storeName: store.storeName,
      slug: store.slug,
      referralCode: store.referralCode,
      status: store.status,
    };
  } catch (error) {
    if (!lookupWarned) {
      lookupWarned = true;
      console.warn(
        "[Contractor] Approving affiliate lookup skipped",
        error instanceof Error ? error.message : "unknown error",
      );
    }
    return null;
  }
}

/** Same lookup for callers that do not already hold a database handle. */
export async function approvingAffiliateForContractorUser(
  contractorUserId: number,
): Promise<ContractorApprovingAffiliate | null> {
  const db = await getDb();
  if (!db) return null;
  return approvingAffiliateForContractor(db, contractorUserId);
}
