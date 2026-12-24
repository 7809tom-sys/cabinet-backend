import { describe, expect, it, vi } from "vitest";
import {
  collectDesignLeadVisit,
  formatDesignLeadOwnerNotice,
  isPublicIp,
  parseUserAgent,
  requestClientIp,
  sanitizeHttpUrl,
} from "./designLeadAnalytics";

describe("design lead visit analytics", () => {
  it("parses device type and browser from the request user agent", () => {
    expect(parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toEqual({
      deviceType: "mobile",
      browser: "Safari",
    });
    expect(parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")).toEqual({
      deviceType: "desktop",
      browser: "Chrome",
    });
    expect(parseUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toEqual({
      deviceType: "tablet",
      browser: "Safari",
    });
  });

  it("keeps only http(s) referrer and landing URLs", () => {
    expect(sanitizeHttpUrl("https://www.google.com/search?q=cabinets")).toBe("https://www.google.com/search?q=cabinets");
    expect(sanitizeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeHttpUrl("not a url")).toBeNull();
  });

  it("uses the platform request IP and ignores private addresses", () => {
    expect(isPublicIp("8.8.8.8")).toBe(true);
    expect(isPublicIp("127.0.0.1")).toBe(false);
    expect(requestClientIp({ ip: "8.8.8.8", headers: { "x-forwarded-for": "1.1.1.1" } })).toBe("8.8.8.8");
  });

  it("does not trust spoofable geo headers for location", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      city: "Sarasota",
      region: "Florida",
      region_code: "FL",
      country: "United States",
      country_code: "US",
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const visit = await collectDesignLeadVisit({
      req: {
        ip: "8.8.8.8",
        headers: {
          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          referer: "https://www.oldguyscabinetry.com/design?utm_source=google&utm_medium=cpc&utm_campaign=spring",
          "x-vercel-ip-city": "SpoofCity",
          "x-vercel-ip-country": "ZZ",
          "cf-ipcountry": "ZZ",
        },
      },
      input: {
        referrer: "https://www.google.com/",
        landingPage: "https://www.oldguyscabinetry.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring",
      },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(visit.city).toBe("Sarasota");
    expect(visit.region).toBe("FL");
    expect(visit.country).toBe("US");
    expect(visit.deviceType).toBe("desktop");
    expect(visit.browser).toBe("Chrome");
    expect(visit.referrer).toBe("https://www.google.com/");
    expect(visit.landingPage).toBe("https://www.oldguyscabinetry.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring");
    expect(visit.utmSource).toBe("google");
    expect(visit.utmMedium).toBe("cpc");
    expect(visit.utmCampaign).toBe("spring");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("leaves location empty when the lookup fails", async () => {
    const visit = await collectDesignLeadVisit({
      req: { ip: "8.8.8.8", headers: {} },
      fetchImpl: (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    });
    expect(visit.city).toBeNull();
    expect(visit.region).toBeNull();
    expect(visit.country).toBeNull();
  });
});

describe("design lead owner email", () => {
  it("keeps the existing contact line and adds visit details when present", () => {
    const text = formatDesignLeadOwnerNotice(
      "Test User · visitor@example.com · 5551234567 started a design.",
      {
        city: "Sarasota",
        region: "FL",
        country: "US",
        deviceType: "mobile",
        browser: "Safari",
        referrer: "https://www.google.com/",
        landingPage: "https://www.oldguyscabinetry.com/design?utm_source=google",
        utmSource: "google",
        utmMedium: "cpc",
        utmCampaign: "spring",
      },
    );
    expect(text).toBe([
      "Test User · visitor@example.com · 5551234567 started a design.",
      "Location: Sarasota, FL, US",
      "Device: mobile · Safari",
      "Referrer: https://www.google.com/",
      "Landing page: https://www.oldguyscabinetry.com/design?utm_source=google",
      "Campaign: google / cpc / spring",
    ].join("\n"));
  });

  it("stays a single readable line when visit details are missing", () => {
    expect(formatDesignLeadOwnerNotice(
      "Test User · visitor@example.com · 5551234567 started a design.",
      {
        city: null,
        region: null,
        country: null,
        deviceType: null,
        browser: null,
        referrer: null,
        landingPage: null,
        utmSource: null,
        utmMedium: null,
        utmCampaign: null,
      },
    )).toBe("Test User · visitor@example.com · 5551234567 started a design.");
  });
});
