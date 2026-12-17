import { describe, expect, it } from "vitest";
import {
  legacySocialColumns,
  publicSocialLinks,
  sanitizeSocialLinkDrafts,
  validateSocialProfileUrl,
  type AffiliateSocialPlatform,
} from "./affiliateSocialLinks";

const SHARE_HINT = /Google Maps → Share → Copy link/;
const EMBED_HINT = /Plugins & Add-ons → Custom widget code/;

describe("affiliate social links", () => {
  it("accepts https profile links on the expected domain and rejects passwords", () => {
    expect(validateSocialProfileUrl("instagram", "https://instagram.com/example")).toMatchObject({ ok: true, url: "https://instagram.com/example" });
    expect(validateSocialProfileUrl("facebook", "http://facebook.com/example")).toMatchObject({ ok: true, url: "https://facebook.com/example" });
    expect(validateSocialProfileUrl("facebook", "https://instagram.com/example").ok).toBe(false);
    expect(validateSocialProfileUrl("facebook", "https://user:secret@facebook.com/example").ok).toBe(false);
    expect(validateSocialProfileUrl("x", "https://x.com/example?password=nope").ok).toBe(false);
    expect(validateSocialProfileUrl("google_business", "https://g.page/example-store")).toMatchObject({ ok: true, url: "https://g.page/example-store" });
    expect(validateSocialProfileUrl("custom", "https://example.com/store")).toMatchObject({ ok: true, url: "https://example.com/store" });
  });

  it("publishes only enabled links and falls back to legacy columns when the json field is empty", () => {
    expect(publicSocialLinks([
      { id: "a", platform: "tiktok", label: "TikTok", url: "https://www.tiktok.com/@example", handle: "example", enabled: true, sortOrder: 1 },
      { id: "b", platform: "yelp", label: "Yelp", url: "https://www.yelp.com/biz/example", handle: null, enabled: false, sortOrder: 0 },
    ], { facebookUrl: "https://facebook.com/should-not-win" })).toEqual([
      { platform: "tiktok", label: "TikTok", url: "https://www.tiktok.com/@example" },
    ]);

    expect(publicSocialLinks(null, {
      facebookUrl: "https://facebook.com/legacy",
      instagramUrl: "javascript:alert(1)",
    })).toEqual([
      { platform: "facebook", label: "Facebook", url: "https://facebook.com/legacy" },
    ]);
  });

  it("stores urls and handles only", () => {
    const saved = sanitizeSocialLinkDrafts([
      { platform: "facebook", url: "https://facebook.com/example", handle: "@Example", enabled: true },
      { platform: "instagram", url: "", handle: "" },
    ]);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.links).toHaveLength(1);
    expect(saved.links[0]).not.toHaveProperty("password");
    expect(saved.links[0].handle).toBe("Example");
    expect(legacySocialColumns(saved.links).facebookUrl).toBe("https://facebook.com/example");
    expect(JSON.stringify(saved.links)).not.toMatch(/password|token/i);
  });

  it("accepts a normal public link for every platform", () => {
    const cases: Array<[AffiliateSocialPlatform, string, string]> = [
      ["facebook", "https://www.facebook.com/example", "https://www.facebook.com/example"],
      ["instagram", "https://www.instagram.com/example", "https://www.instagram.com/example"],
      ["tiktok", "https://www.tiktok.com/@example", "https://www.tiktok.com/@example"],
      ["youtube", "https://www.youtube.com/@example", "https://www.youtube.com/@example"],
      ["pinterest", "https://www.pinterest.com/example", "https://www.pinterest.com/example"],
      ["x", "https://x.com/example", "https://x.com/example"],
      ["linkedin", "https://www.linkedin.com/company/example", "https://www.linkedin.com/company/example"],
      ["houzz", "https://www.houzz.com/pro/example", "https://www.houzz.com/pro/example"],
      ["google_business", "https://maps.app.goo.gl/abc123", "https://maps.app.goo.gl/abc123"],
      ["yelp", "https://www.yelp.com/biz/example", "https://www.yelp.com/biz/example"],
      ["nextdoor", "https://nextdoor.com/pages/example", "https://nextdoor.com/pages/example"],
      ["custom", "https://example.com/store", "https://example.com/store"],
    ];
    for (const [platform, input, url] of cases) {
      expect(validateSocialProfileUrl(platform, input), platform).toMatchObject({ ok: true, url, handle: null });
    }
  });

  it("adds https when it is missing and upgrades http", () => {
    const cases: Array<[AffiliateSocialPlatform, string, string]> = [
      ["facebook", "facebook.com/example", "https://facebook.com/example"],
      ["facebook", "HTTP://Facebook.com/Example", "https://facebook.com/Example"],
      ["facebook", "//www.facebook.com/example", "https://www.facebook.com/example"],
      ["instagram", "www.instagram.com/example", "https://www.instagram.com/example"],
      ["tiktok", "vm.tiktok.com/Zabc123", "https://vm.tiktok.com/Zabc123"],
      ["youtube", "youtu.be/abc123", "https://youtu.be/abc123"],
      ["pinterest", "pinterest.com/example", "https://pinterest.com/example"],
      ["x", "twitter.com/example", "https://twitter.com/example"],
      ["linkedin", "www.linkedin.com/in/example", "https://www.linkedin.com/in/example"],
      ["houzz", "houzz.com/pro/example", "https://houzz.com/pro/example"],
      ["google_business", "maps.google.com/?cid=123", "https://maps.google.com/?cid=123"],
      ["google_business", "www.google.com/maps/place/Example", "https://www.google.com/maps/place/Example"],
      ["yelp", "yelp.com/biz/example", "https://yelp.com/biz/example"],
      ["nextdoor", "nextdoor.com/pages/example", "https://nextdoor.com/pages/example"],
      ["custom", "example.com/store", "https://example.com/store"],
      ["custom", "http://example.com/store", "https://example.com/store"],
    ];
    for (const [platform, input, url] of cases) {
      expect(validateSocialProfileUrl(platform, input), `${platform} ${input}`).toMatchObject({ ok: true, url });
    }
  });

  it("accepts mobile share links", () => {
    const cases: Array<[AffiliateSocialPlatform, string, string]> = [
      ["facebook", "fb.me/example", "https://fb.me/example"],
      ["facebook", "http://fb.watch/abc123", "https://fb.watch/abc123"],
      ["instagram", "instagr.am/example", "https://instagr.am/example"],
      ["tiktok", "vt.tiktok.com/ZSabc", "https://vt.tiktok.com/ZSabc"],
      ["youtube", "http://youtu.be/abc123", "https://youtu.be/abc123"],
      ["pinterest", "pin.it/abc123", "https://pin.it/abc123"],
      ["linkedin", "lnkd.in/abc123", "https://lnkd.in/abc123"],
      ["linkedin", "http://www.lnkd.in/abc123", "https://www.lnkd.in/abc123"],
      ["yelp", "yelp.to/abc123", "https://yelp.to/abc123"],
      ["yelp", "http://yelp.to/abc123?utm_source=share", "https://yelp.to/abc123?utm_source=share"],
      ["google_business", "share.google/abc123", "https://share.google/abc123"],
      ["google_business", "http://g.co/kgs/abc123", "https://g.co/kgs/abc123"],
      ["google_business", "https://g.co/KGS/AbC", "https://g.co/KGS/AbC"],
      ["google_business", "goo.gl/maps/abc123", "https://goo.gl/maps/abc123"],
      ["google_business", "https://maps.app.goo.gl/abc123", "https://maps.app.goo.gl/abc123"],
    ];
    for (const [platform, input, url] of cases) {
      expect(validateSocialProfileUrl(platform, input), `${platform} ${input}`).toMatchObject({ ok: true, url });
    }
  });

  it("turns @handles into public profile urls", () => {
    const cases: Array<[AffiliateSocialPlatform, string, string, string]> = [
      ["facebook", "@Example", "https://www.facebook.com/Example", "Example"],
      ["instagram", "@example.shop", "https://www.instagram.com/example.shop", "example.shop"],
      ["tiktok", "@example", "https://www.tiktok.com/@example", "example"],
      ["youtube", "@@Example", "https://www.youtube.com/@Example", "Example"],
      ["pinterest", "@example", "https://www.pinterest.com/example", "example"],
      ["x", "@example", "https://x.com/example", "example"],
      ["linkedin", "@example", "https://www.linkedin.com/in/example", "example"],
      ["houzz", "@example", "https://www.houzz.com/pro/example", "example"],
      ["yelp", "@example", "https://www.yelp.com/biz/example", "example"],
      ["nextdoor", "@example", "https://nextdoor.com/pages/example", "example"],
      ["instagram", "cabinets", "https://www.instagram.com/cabinets", "cabinets"],
    ];
    for (const [platform, input, url, handle] of cases) {
      expect(validateSocialProfileUrl(platform, input), `${platform} ${input}`).toEqual({ ok: true, url, handle });
    }

    const fromHandleField = sanitizeSocialLinkDrafts([
      { platform: "tiktok", url: "", handle: "@shop" },
      { platform: "x", url: "x.com/kept", handle: "@ignored" },
    ]);
    expect(fromHandleField.ok).toBe(true);
    if (!fromHandleField.ok) return;
    expect(fromHandleField.links[0]).toMatchObject({ platform: "tiktok", url: "https://www.tiktok.com/@shop", handle: "shop" });
    expect(fromHandleField.links[1]).toMatchObject({ platform: "x", url: "https://x.com/kept", handle: "ignored" });
  });

  it("rejects the private Google dashboard and incomplete or unrelated Google links", () => {
    for (const input of [
      "https://business.google.com/locations",
      "business.google.com/u/0/locations",
      "http://business.google.com",
      "https://www.business.google.com/dashboard",
      "https://ads.business.google.com/home",
    ]) {
      const result = validateSocialProfileUrl("google_business", input);
      expect(result.ok, input).toBe(false);
      if (result.ok) continue;
      expect(result.message, input).toMatch(/private Google dashboard/);
      expect(result.message).toMatch(SHARE_HINT);
    }
    expect(validateSocialProfileUrl("custom", "https://business.google.com/locations").ok).toBe(false);
    expect(validateSocialProfileUrl("facebook", "business.google.com/locations").ok).toBe(false);

    const homepage = validateSocialProfileUrl("google_business", "https://google.com");
    expect(homepage.ok).toBe(false);
    if (!homepage.ok) expect(homepage.message).toMatch(SHARE_HINT);
    expect(validateSocialProfileUrl("google_business", "https://g.co/pay/abc").ok).toBe(false);
    expect(validateSocialProfileUrl("google_business", "https://goo.gl/abcd").ok).toBe(false);
    expect(validateSocialProfileUrl("google_business", "https://share.google").ok).toBe(false);
    expect(validateSocialProfileUrl("google_business", "https://evil.com/maps").ok).toBe(false);

    const handle = validateSocialProfileUrl("google_business", "@example");
    expect(handle.ok).toBe(false);
    if (!handle.ok) expect(handle.message).toMatch(SHARE_HINT);

    expect(publicSocialLinks([
      { id: "g", platform: "google_business", label: "Google", url: "https://business.google.com/locations", handle: null, enabled: true, sortOrder: 0 },
      { id: "ok", platform: "google_business", label: "Google", url: "share.google/abc123", handle: null, enabled: true, sortOrder: 1 },
    ])).toEqual([
      { platform: "google_business", label: "Google", url: "https://share.google/abc123" },
    ]);
  });

  it("sends script and iframe snippets to custom widget code", () => {
    for (const input of [
      "<script src=\"https://widgets.example/embed.js\"></script>",
      "<iframe src=\"https://facebook.com/plugins/page.php\"></iframe>",
      "  < SCRIPT >alert(1)</script>",
      "<iframe src=\"https://www.youtube.com/embed/abc\"></iframe>",
    ]) {
      const result = validateSocialProfileUrl("facebook", input);
      expect(result.ok, input).toBe(false);
      if (!result.ok) expect(result.message).toMatch(EMBED_HINT);
    }
    const saved = sanitizeSocialLinkDrafts([
      { platform: "instagram", url: "<iframe src=\"https://instagram.com/example\"></iframe>" },
    ]);
    expect(saved.ok).toBe(false);
    if (!saved.ok) expect(saved.message).toMatch(EMBED_HINT);

    const custom = validateSocialProfileUrl("custom", "<script>document.write('x')</script>");
    expect(custom.ok).toBe(false);
    if (!custom.ok) expect(custom.message).toMatch(EMBED_HINT);
  });

  it("keeps credential, scheme, length, and private-host protections", () => {
    expect(validateSocialProfileUrl("facebook", "javascript:alert(1)").ok).toBe(false);
    expect(validateSocialProfileUrl("instagram", "data:text/html,hello").ok).toBe(false);
    expect(validateSocialProfileUrl("facebook", "ftp://facebook.com/example").ok).toBe(false);
    expect(validateSocialProfileUrl("x", "https://x.com/example?access_token=abc").ok).toBe(false);
    expect(validateSocialProfileUrl("x", "https://x.com/example#token=abc").ok).toBe(false);
    expect(validateSocialProfileUrl("x", "https://x.com/example?auth=nope").ok).toBe(false);
    expect(validateSocialProfileUrl("x", "https://user@x.com/example").ok).toBe(false);
    expect(validateSocialProfileUrl("custom", "https://localhost/store").ok).toBe(false);
    expect(validateSocialProfileUrl("custom", "http://127.0.0.1/store").ok).toBe(false);
    expect(validateSocialProfileUrl("custom", "@example").ok).toBe(false);
    expect(validateSocialProfileUrl("facebook", `https://facebook.com/${"a".repeat(500)}`).ok).toBe(false);

    const exact = `https://facebook.com/${"a".repeat(512 - "https://facebook.com/".length)}`;
    expect(exact).toHaveLength(512);
    expect(validateSocialProfileUrl("facebook", exact).ok).toBe(true);

    const longMaps = `https://www.google.com/maps/place/${"a".repeat(500)}`;
    const mapsResult = validateSocialProfileUrl("google_business", longMaps);
    expect(mapsResult.ok).toBe(false);
    if (!mapsResult.ok) expect(mapsResult.message).toMatch(SHARE_HINT);
  });

  it("never publishes an empty social icon", () => {
    expect(publicSocialLinks([
      { id: "a", platform: "facebook", label: "Facebook", url: "", handle: null, enabled: true, sortOrder: 0 },
      { id: "b", platform: "instagram", label: "Instagram", url: "   ", handle: null, enabled: true, sortOrder: 1 },
      { id: "c", platform: "yelp", label: "Yelp", url: "yelp.com/biz/example", handle: null, enabled: true, sortOrder: 2 },
      { id: "d", platform: "x", label: "X", url: "https://x.com/example", handle: null, enabled: false, sortOrder: 3 },
    ])).toEqual([
      { platform: "yelp", label: "Yelp", url: "https://yelp.com/biz/example" },
    ]);

    const saved = sanitizeSocialLinkDrafts([
      { platform: "facebook", url: "  ", handle: "  " },
      { platform: "instagram", url: "@shop" },
      { platform: "custom", url: "", handle: "" },
    ]);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.links.map((link) => link.url)).toEqual(["https://www.instagram.com/shop"]);
    expect(publicSocialLinks(saved.links).every((link) => link.url.trim().length > 0)).toBe(true);
  });
});
