import { and, eq, or, type SQL } from "drizzle-orm";
import { contractorAccessRequests } from "../../drizzle/schema";
import {
  normalizeContractorEmail,
  type ContractorApprovalClaim,
  type ContractorClaimIdentity,
} from "./contractorAccessPolicy";

type Database = NonNullable<Awaited<ReturnType<typeof import("../db").getDb>>>;

/**
 * Approved requests that can claim this contractor, by linked account id or by
 * the email an affiliate filed. The caller picks the winner with
 * approvingAffiliateClaim / firstApprovedContractorClaim.
 *
 * An identity with neither a user id nor an email has no claims; it must never
 * fall back to every approved row.
 */
export async function loadApprovedContractorClaims(
  db: Database,
  identity: ContractorClaimIdentity,
): Promise<ContractorApprovalClaim[]> {
  const filters: SQL[] = [];
  if (identity.userId != null) {
    filters.push(eq(contractorAccessRequests.userId, identity.userId));
  }
  const email = normalizeContractorEmail(identity.contractorEmail);
  if (email) {
    filters.push(eq(contractorAccessRequests.contractorEmail, email));
  }
  if (filters.length === 0) return [];
  return db
    .select({
      id: contractorAccessRequests.id,
      userId: contractorAccessRequests.userId,
      contractorEmail: contractorAccessRequests.contractorEmail,
      status: contractorAccessRequests.status,
      affiliateId: contractorAccessRequests.affiliateId,
      reviewedAt: contractorAccessRequests.reviewedAt,
    })
    .from(contractorAccessRequests)
    .where(and(
      eq(contractorAccessRequests.status, "approved"),
      filters.length === 1 ? filters[0] : or(...filters),
    ));
}
