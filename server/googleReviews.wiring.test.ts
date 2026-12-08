import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (relative: string) => readFileSync(resolve(process.cwd(), relative), "utf8");

describe("Google reviews storefront wiring", () => {
  it("projects the place ID publicly but never the encrypted keys", () => {
    const privacy = source("server/lib/affiliatePrivacy.ts");
    expect(privacy).toContain("googlePlaceId: readStoredGooglePlaceId(a.googlePlaceId)");
    expect(privacy).toContain("googlePlacesApiKeyEnc");
    expect(privacy).toContain("hasGooglePlacesApiKey: owner ? Boolean(row.googlePlacesApiKeyEnc) : false");
  });

  it("fetches with the Places field mask and keeps keys server-side", () => {
    const router = source("server/routers/googleReviews.ts");
    expect(router).toContain("GOOGLE_PLACES_FIELD_MASK");
    expect(router).toContain("X-Goog-Api-Key");
    expect(router).toContain('"X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK');
    expect(router).toContain("decryptGoogleApiKey(row.googlePlacesApiKeyEnc)");
    expect(router).toContain("bySlug: publicProcedure");
    expect(router).not.toContain("return { apiKey");
  });
});
