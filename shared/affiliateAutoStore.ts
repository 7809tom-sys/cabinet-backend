/**
 * Shared, DB-free naming rules for the store an affiliate gets automatically
 * when they create an affiliate account.
 *
 * The store is real from the first sign-in: it has a public slug, a referral
 * code, and the same storefront defaults an admin-created store receives. These
 * helpers only suggest names; the server resolves collisions against the
 * database and appends a numeric suffix.
 */
import { deriveReferralCode, normalizeReferralCode } from "./affiliate";
import {
  STOREFRONT_NAME_MIN_LENGTH,
  isReservedStorefrontSlug,
  storefrontSlugFromName,
} from "./affiliateStorefrontName";

export const AUTO_STORE_NAME_MAX_LENGTH = 256;
export const AUTO_STORE_SLUG_MAX_LENGTH = 64;
export const AUTO_REFERRAL_CODE_MAX_LENGTH = 32;

/** A readable store name from the company, person, or email local part. */
export function suggestAffiliateStoreName(input: {
  name?: string | null;
  companyName?: string | null;
  email?: string | null;
}): string {
  const company = (input.companyName ?? "").trim();
  if (company) return company.slice(0, AUTO_STORE_NAME_MAX_LENGTH);
  const person = (input.name ?? "").trim();
  if (person) return person.slice(0, AUTO_STORE_NAME_MAX_LENGTH);
  const localPart = (input.email ?? "").split("@")[0] ?? "";
  const fromEmail = localPart
    .replace(/[._+-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (fromEmail) return fromEmail.slice(0, AUTO_STORE_NAME_MAX_LENGTH);
  return "New Cabinet Store";
}

function withNumericSuffix(base: string, suffix: number, maxLength: number): string {
  const tail = `-${suffix}`;
  const room = Math.max(1, maxLength - tail.length);
  return `${base.slice(0, room).replace(/-+$/, "")}${tail}`;
}

/**
 * Slug candidates in priority order. The base slug is omitted when it is
 * reserved or too short; suffixes are still usable because they form a new
 * word ("test-2", "admin-3") not on the platform's reserved list.
 */
export function affiliateSlugCandidates(storeName: string, limit = 20): string[] {
  const base = storefrontSlugFromName(storeName).slice(0, AUTO_STORE_SLUG_MAX_LENGTH);
  const fallbackBase = base || "store";
  const candidates: string[] = [];
  if (
    base.length >= STOREFRONT_NAME_MIN_LENGTH
    && !isReservedStorefrontSlug(base)
  ) {
    candidates.push(base);
  }
  for (let suffix = 2; suffix <= Math.max(2, limit); suffix += 1) {
    const next = withNumericSuffix(fallbackBase, suffix, AUTO_STORE_SLUG_MAX_LENGTH);
    if (!candidates.includes(next)) candidates.push(next);
  }
  return candidates;
}

/** Referral codes are uppercase alphanumerics; suffixes keep them unique. */
export function affiliateReferralCodeCandidates(storeName: string, limit = 20): string[] {
  const base = normalizeReferralCode(deriveReferralCode(storeName)).slice(0, AUTO_REFERRAL_CODE_MAX_LENGTH);
  const usableBase = base.length >= 2 ? base : "STORE";
  const candidates = [usableBase];
  for (let suffix = 2; suffix <= Math.max(2, limit); suffix += 1) {
    const next = withNumericSuffix(usableBase, suffix, AUTO_REFERRAL_CODE_MAX_LENGTH)
      .replace(/-/g, "");
    if (next && !candidates.includes(next)) candidates.push(next);
  }
  return candidates;
}

/** True when the user's current role may be promoted to the affiliate role. */
export function canAutoPromoteToAffiliate(role: string | null | undefined): boolean {
  return role == null || role === "user" || role === "partner";
}
