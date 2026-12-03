import { and, eq, isNull, or } from "drizzle-orm";
import { contractorAccessRequests, users } from "../../drizzle/schema";
import {
  approvingAffiliateClaim,
  firstApprovedContractorClaim,
  normalizeContractorEmail,
} from "./contractorAccessPolicy";

type Database = NonNullable<Awaited<ReturnType<typeof import("../db").getDb>>>;

let missingColumnWarned = false;

type LinkableUser = {
  id: number;
  role: string;
  email?: string | null;
};

/**
 * When someone signs up or signs in with the email on an approved
 * affiliate-submitted contractor request, attach this account and grant
 * role contractor. Only role "user" is promoted. Affiliate (partner), admin,
 * and every other role stay as they are.
 *
 * A contractor belongs to the store whose approval granted access. When more
 * than one store approved the same email, only the earliest store's row is
 * linked; the other rows stay untouched instead of being attached in a batch.
 * The same rule drives pricing, so the linked row and the priced store match.
 * A house row already linked to the account does not stop the store's row from
 * being claimed, and a repeated sign-in is a no-op.
 *
 * Called from the live auth writes: createEmailUser (first Supabase sign-up),
 * upsertUser (legacy OAuth upsert), and authenticateSupabaseBearer (every
 * later sign-in, after owner and vendor role sync). A missing column, before
 * docs/sql/0237_affiliate_contractor_requests.tidb.sql is applied, is logged
 * and ignored so sign-in keeps working.
 */
export async function linkApprovedContractorAccess<T extends LinkableUser>(
  db: Database,
  user: T,
): Promise<T> {
  const email = normalizeContractorEmail(user.email);
  if (!email) return user;
  let promoted = false;
  try {
    const rows = await db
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
        or(
          eq(contractorAccessRequests.userId, user.id),
          eq(contractorAccessRequests.contractorEmail, email),
        ),
      ));
    // A row already attached to a different account stays with that account.
    const claimable = rows.filter((row) => row.userId == null || row.userId === user.id);
    const identity = { userId: user.id, contractorEmail: email };
    const alreadyLinked = claimable.some((row) => row.userId === user.id);
    const storeApproval = approvingAffiliateClaim(claimable, identity);
    // Claim a store's row even when a house approval was linked first, so
    // pricing can find the store that approved this contractor. Once the
    // account and the store's row are linked, signing in again is a no-op.
    const fallback = alreadyLinked ? null : firstApprovedContractorClaim(claimable, identity);
    const approval = storeApproval
      ? (storeApproval.userId == null ? storeApproval : fallback)
      : fallback;
    if (!approval) return user;
    if (user.role === "user") {
      await db.update(users).set({ role: "contractor" }).where(and(
        eq(users.id, user.id),
        eq(users.role, "user"),
      ));
      promoted = true;
    }
    await db.update(contractorAccessRequests).set({ userId: user.id }).where(and(
      eq(contractorAccessRequests.id, approval.id),
      isNull(contractorAccessRequests.userId),
    ));
  } catch (error) {
    if (!missingColumnWarned) {
      missingColumnWarned = true;
      console.warn(
        "[Auth] Approved contractor link skipped",
        error instanceof Error ? error.message : "unknown error",
      );
    }
  }
  return promoted ? { ...user, role: "contractor" as T["role"] } : user;
}
