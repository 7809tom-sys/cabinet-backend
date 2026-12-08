import { describe, expect, it } from "vitest";
import {
  affiliateReferralCodeCandidates,
  affiliateSlugCandidates,
  canAutoPromoteToAffiliate,
  suggestAffiliateStoreName,
} from "./affiliateAutoStore";

describe("affiliate signup store naming", () => {
  it("prefers the company name, then the person, then the email local part", () => {
    expect(suggestAffiliateStoreName({ companyName: "Oak & Iron Cabinetry", name: "Ada Lovelace" })).toBe("Oak & Iron Cabinetry");
    expect(suggestAffiliateStoreName({ companyName: "  ", name: "Ada Lovelace" })).toBe("Ada Lovelace");
    expect(suggestAffiliateStoreName({ email: "ada.lovelace+cabinets@example.com" })).toBe("ada lovelace cabinets");
    expect(suggestAffiliateStoreName({})).toBe("New Cabinet Store");
  });

  it("offers a clean slug first and numeric suffixes on collision", () => {
    expect(affiliateSlugCandidates("Oak & Iron Cabinetry").slice(0, 3)).toEqual([
      "oak-iron-cabinetry",
      "oak-iron-cabinetry-2",
      "oak-iron-cabinetry-3",
    ]);
  });

  it("never offers a reserved platform slug as the first choice", () => {
    const candidates = affiliateSlugCandidates("Admin");
    expect(candidates).not.toContain("admin");
    expect(candidates[0]).toBe("admin-2");
  });

  it("limits suffix candidates to the slug column length", () => {
    const longName = "A".repeat(120);
    const candidates = affiliateSlugCandidates(longName);
    expect(candidates.every((slug) => slug.length <= 64)).toBe(true);
  });

  it("offers uppercase alphanumeric referral codes with numeric suffixes", () => {
    expect(affiliateReferralCodeCandidates("Oak & Iron Cabinetry").slice(0, 2)).toEqual([
      "OAKIRONCABINETRY",
      "OAKIRONCABINETRY2",
    ]);
    expect(affiliateReferralCodeCandidates("!!!").slice(0, 2)).toEqual(["STORE", "STORE2"]);
  });

  it("only promotes ordinary or already-affiliate accounts", () => {
    expect(canAutoPromoteToAffiliate("user")).toBe(true);
    expect(canAutoPromoteToAffiliate("partner")).toBe(true);
    expect(canAutoPromoteToAffiliate(null)).toBe(true);
    expect(canAutoPromoteToAffiliate("admin")).toBe(false);
    expect(canAutoPromoteToAffiliate("distributor")).toBe(false);
  });
});
