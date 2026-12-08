import { z } from "zod";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { affiliates } from "../../drizzle/schema";
import { resolveAffiliateAccess } from "../lib/affiliateAccess";
import { decryptGoogleApiKey, encryptGoogleApiKey } from "../lib/googleReviewsCrypto";
import {
  GOOGLE_MAPS_EMBED_KEY_ENV,
  GOOGLE_PLACES_FIELD_MASK,
  GOOGLE_PLACES_KEY_ENV,
  googleReadReviewsUrl,
  googleWriteReviewUrl,
  parseGooglePlaceInput,
  readStoredGooglePlaceId,
  validateGoogleApiKeyInput,
  type GooglePlaceCredentialsStatus,
  type GooglePlacesReview,
  type GoogleReviewsLinks,
  type GoogleReviewsResult,
} from "@shared/googleReviews";

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const REVIEWS_SELECT = {
  id: affiliates.id,
  storeName: affiliates.storeName,
  slug: affiliates.slug,
  status: affiliates.status,
  storefrontEnabled: affiliates.storefrontEnabled,
  googlePlaceId: affiliates.googlePlaceId,
  googlePlacesApiKeyEnc: affiliates.googlePlacesApiKeyEnc,
  googleMapsEmbedApiKeyEnc: affiliates.googleMapsEmbedApiKeyEnc,
  googlePlacesApiKeyUpdatedAt: affiliates.googlePlacesApiKeyUpdatedAt,
  googleMapsEmbedApiKeyUpdatedAt: affiliates.googleMapsEmbedApiKeyUpdatedAt,
};

function platformKey(name: string): string | null {
  const value = (process.env[name] ?? "").trim();
  return value || null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

async function reviewOwner(ctx: { user: { id: number; role: string; email: string | null } }, affiliateId?: number) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
  if (ctx.user.role === "admin") {
    if (affiliateId == null) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an affiliate." });
    return { db, affiliateId };
  }
  const access = await resolveAffiliateAccess(db, ctx.user);
  if (!access?.isOwner) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only the affiliate owner can manage Google reviews." });
  }
  if (affiliateId != null && affiliateId !== access.affiliateId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You can only manage your own store." });
  }
  return { db, affiliateId: access.affiliateId };
}

async function credentialsStatus(db: Database, affiliateId: number): Promise<GooglePlaceCredentialsStatus> {
  const [row] = await db.select({
    googlePlaceId: affiliates.googlePlaceId,
    googlePlacesApiKeyEnc: affiliates.googlePlacesApiKeyEnc,
    googleMapsEmbedApiKeyEnc: affiliates.googleMapsEmbedApiKeyEnc,
    googlePlacesApiKeyUpdatedAt: affiliates.googlePlacesApiKeyUpdatedAt,
    googleMapsEmbedApiKeyUpdatedAt: affiliates.googleMapsEmbedApiKeyUpdatedAt,
  }).from(affiliates).where(eq(affiliates.id, affiliateId)).limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Affiliate not found." });
  const hasPlacesApiKey = Boolean(row.googlePlacesApiKeyEnc);
  return {
    placeId: readStoredGooglePlaceId(row.googlePlaceId),
    hasPlacesApiKey,
    hasMapsEmbedApiKey: Boolean(row.googleMapsEmbedApiKeyEnc),
    placesApiKeyUpdatedAt: row.googlePlacesApiKeyUpdatedAt?.toISOString() ?? null,
    mapsEmbedApiKeyUpdatedAt: row.googleMapsEmbedApiKeyUpdatedAt?.toISOString() ?? null,
    credentialsSource: hasPlacesApiKey
      ? "affiliate"
      : platformKey(GOOGLE_PLACES_KEY_ENV)
        ? "platform"
        : "none",
  };
}

function unavailable(code: "not-connected" | "invalid-place" | "rate-limited" | "upstream-error"): GoogleReviewsResult {
  const message = code === "not-connected"
    ? "Google reviews aren't connected for this store yet."
    : code === "invalid-place"
      ? "Google couldn't find that place ID. Check it in the affiliate portal."
      : code === "rate-limited"
        ? "Google is rate-limiting review requests right now. Try again in a moment."
        : "Google reviews couldn't be loaded just now. Try again in a moment.";
  return { status: "unavailable", code, message };
}

/**
 * Fetch Place Details (New) and map it to the storefront contract.
 *
 * The API key never leaves this function. Review content is returned to the
 * caller and is never written to the database or a cache.
 */
async function fetchGoogleReviews(input: {
  placeId: string;
  apiKey: string;
  embedApiKey: string | null;
  storeName: string;
}): Promise<GoogleReviewsResult> {
  const endpoint = `https://places.googleapis.com/v1/places/${encodeURIComponent(input.placeId)}`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers: {
        "X-Goog-Api-Key": input.apiKey,
        "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    console.error("[Google Reviews] Places request failed:", error instanceof Error ? error.message : "unknown error");
    return unavailable("upstream-error");
  }

  if (!response.ok) {
    if (response.status === 429) return unavailable("rate-limited");
    if (response.status === 400 || response.status === 404) return unavailable("invalid-place");
    console.error(`[Google Reviews] Places responded ${response.status}`);
    return unavailable("upstream-error");
  }

  let body: Record<string, unknown>;
  try {
    body = await response.json() as Record<string, unknown>;
  } catch {
    return unavailable("upstream-error");
  }

  const displayName = body.displayName && typeof body.displayName === "object"
    ? text((body.displayName as { text?: unknown }).text)
    : null;
  const reviews = Array.isArray(body.reviews) ? body.reviews as GooglePlacesReview[] : [];
  const rawLinks = body.googleMapsLinks && typeof body.googleMapsLinks === "object"
    ? body.googleMapsLinks as Record<string, unknown>
    : {};
  const links: GoogleReviewsLinks = {
    place: text(rawLinks.placeUri),
    reviews: text(rawLinks.reviewsUri) ?? googleReadReviewsUrl(input.placeId, displayName ?? input.storeName),
    writeReview: text(rawLinks.writeAReviewUri) ?? googleWriteReviewUrl(input.placeId),
  };
  return {
    status: "ok",
    placeId: input.placeId,
    placeName: displayName,
    rating: typeof body.rating === "number" ? body.rating : null,
    userRatingCount: typeof body.userRatingCount === "number" ? body.userRatingCount : null,
    reviews,
    links,
    fetchedAt: new Date().toISOString(),
    embedApiKey: input.embedApiKey,
  };
}

export const googleReviewsRouter = router({
  // Public storefront read. Only a published storefront is served.
  bySlug: publicProcedure
    .input(z.object({ slug: z.string().trim().min(1).max(64) }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return unavailable("upstream-error");
      const [row] = await db.select(REVIEWS_SELECT).from(affiliates)
        .where(eq(affiliates.slug, input.slug.toLowerCase())).limit(1);
      if (!row || !row.storefrontEnabled || row.status === "inactive") return unavailable("not-connected");

      const placeId = readStoredGooglePlaceId(row.googlePlaceId);
      if (!placeId) {
        return {
          status: "not-configured" as const,
          message: "Google reviews aren't connected for this store yet.",
        };
      }

      let affiliateKey: string | null = null;
      try {
        affiliateKey = decryptGoogleApiKey(row.googlePlacesApiKeyEnc);
      } catch (error) {
        console.error("[Google Reviews] Saved affiliate key could not be decrypted");
      }
      const apiKey = affiliateKey ?? platformKey(GOOGLE_PLACES_KEY_ENV);
      if (!apiKey) {
        return {
          status: "not-configured" as const,
          message: "Google reviews are not configured yet.",
        };
      }

      let embedApiKey: string | null = null;
      try {
        embedApiKey = decryptGoogleApiKey(row.googleMapsEmbedApiKeyEnc);
      } catch {
        console.error("[Google Reviews] Saved embed key could not be decrypted");
      }
      embedApiKey ??= platformKey(GOOGLE_MAPS_EMBED_KEY_ENV);

      return fetchGoogleReviews({ placeId, apiKey, embedApiKey, storeName: row.storeName });
    }),

  // Owner/admin connection status. Booleans only; no key value is returned.
  credentials: protectedProcedure
    .input(z.object({ affiliateId: z.number().int().positive().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const owner = await reviewOwner(ctx, input?.affiliateId);
      return credentialsStatus(owner.db, owner.affiliateId);
    }),

  // Save the affiliate's own Place ID and API keys. Keys are write-only.
  saveCredentials: protectedProcedure
    .input(z.object({
      affiliateId: z.number().int().positive().optional(),
      placeId: z.string().max(512).nullable().optional(),
      placesApiKey: z.string().max(200).nullable().optional(),
      mapsEmbedApiKey: z.string().max(200).nullable().optional(),
      clearPlacesApiKey: z.boolean().optional(),
      clearMapsEmbedApiKey: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const owner = await reviewOwner(ctx, input.affiliateId);
      const updates: Record<string, unknown> = {};

      if (input.placeId !== undefined) {
        const raw = (input.placeId ?? "").trim();
        if (!raw) {
          updates.googlePlaceId = null;
          updates.googlePlaceRefreshedAt = null;
        } else {
          const parsed = parseGooglePlaceInput(raw);
          if (!parsed.ok) throw new TRPCError({ code: "BAD_REQUEST", message: parsed.message });
          updates.googlePlaceId = parsed.placeId;
          updates.googlePlaceRefreshedAt = new Date();
        }
      }

      if (input.clearPlacesApiKey) {
        updates.googlePlacesApiKeyEnc = null;
        updates.googlePlacesApiKeyUpdatedAt = null;
      } else {
        const checked = validateGoogleApiKeyInput(input.placesApiKey, "Places API key");
        if (!checked.ok) throw new TRPCError({ code: "BAD_REQUEST", message: checked.message });
        if (checked.key) {
          updates.googlePlacesApiKeyEnc = encryptGoogleApiKey(checked.key);
          updates.googlePlacesApiKeyUpdatedAt = new Date();
        }
      }

      if (input.clearMapsEmbedApiKey) {
        updates.googleMapsEmbedApiKeyEnc = null;
        updates.googleMapsEmbedApiKeyUpdatedAt = null;
      } else {
        const checked = validateGoogleApiKeyInput(input.mapsEmbedApiKey, "Maps Embed key");
        if (!checked.ok) throw new TRPCError({ code: "BAD_REQUEST", message: checked.message });
        if (checked.key) {
          updates.googleMapsEmbedApiKeyEnc = encryptGoogleApiKey(checked.key);
          updates.googleMapsEmbedApiKeyUpdatedAt = new Date();
        }
      }

      if (Object.keys(updates).length > 0) {
        await owner.db.update(affiliates).set(updates).where(eq(affiliates.id, owner.affiliateId));
      }
      return credentialsStatus(owner.db, owner.affiliateId);
    }),
});
