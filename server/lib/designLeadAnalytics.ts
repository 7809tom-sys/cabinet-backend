/**
 * Visit details for a designer launch lead (Tom, Dec 2026).
 *
 * Location is approximate city / region / country only. A street address,
 * postal code, latitude, or longitude is never stored.
 *
 * Production tRPC currently posts to the Railway API host, not through the
 * Vercel rewrite. Vercel geolocation headers therefore do not arrive on
 * captureLead. Railway is also reachable directly, so a visitor could spoof
 * x-vercel-ip-* or cf-ip* headers. Those headers are ignored. Location is
 * derived from the platform-assigned request IP with a free, no-key lookup.
 *
 * Referrer, landing page, and UTM tags are taken from optional browser input
 * when present, then from the request Referer URL. User-Agent supplies device
 * and browser.
 */

export const DESIGN_LEAD_ANALYTICS_FIELDS = [
  "city",
  "region",
  "country",
  "deviceType",
  "browser",
  "referrer",
  "landingPage",
  "utmSource",
  "utmMedium",
  "utmCampaign",
] as const;

export type DesignLeadAnalyticsField = (typeof DESIGN_LEAD_ANALYTICS_FIELDS)[number];

export type DesignLeadAnalytics = Record<DesignLeadAnalyticsField, string | null>;

export const EMPTY_DESIGN_LEAD_ANALYTICS: DesignLeadAnalytics = {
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
};

export type DesignLeadVisitInput = {
  referrer?: string | null;
  landingPage?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
};

export type DesignLeadRequestLike = {
  ip?: string | null;
  headers?: Record<string, unknown> | null;
};

export type ApproximateLocation = {
  city: string | null;
  region: string | null;
  country: string | null;
};

const LOOKUP_TIMEOUT_MS = 1500;
const URL_MAX = 512;
const UTM_MAX = 128;
const PLACE_MAX = 128;

const trimTo = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/[\u0000-\u001f\u007f]/g, "");
  if (!trimmed) return null;
  return trimmed.slice(0, max);
};

const headerValue = (headers: Record<string, unknown> | null | undefined, name: string): string | null => {
  if (!headers) return null;
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (typeof direct === "string") return direct;
  if (Array.isArray(direct) && typeof direct[0] === "string") return direct[0];
  return null;
};

export function parseUserAgent(userAgent: string | null | undefined): { deviceType: string | null; browser: string | null } {
  const ua = trimTo(userAgent, 512);
  if (!ua) return { deviceType: null, browser: null };

  const tablet = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua);
  const mobile = /Mobile|iPhone|iPod|Android.*Mobile|Windows Phone|IEMobile|Opera Mini/i.test(ua);
  const deviceType = tablet ? "tablet" : mobile ? "mobile" : "desktop";

  let browser: string | null = null;
  if (/Edg(?:e|A|iOS)?\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera\//i.test(ua)) browser = "Opera";
  else if (/SamsungBrowser\//i.test(ua)) browser = "Samsung Internet";
  else if (/Firefox\/|FxiOS\//i.test(ua)) browser = "Firefox";
  else if (/CriOS\//i.test(ua) || (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua))) browser = "Chrome";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua) && !/CriOS\//i.test(ua)) browser = "Safari";
  else if (/MSIE |Trident\//i.test(ua)) browser = "Internet Explorer";

  return { deviceType, browser };
}

export function sanitizeHttpUrl(value: unknown, max = URL_MAX): string | null {
  const raw = trimTo(value, max * 2);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.username = "";
    url.password = "";
    url.hash = "";
    const href = url.toString();
    return href.slice(0, max);
  } catch {
    return null;
  }
}

export function sanitizeUtm(value: unknown): string | null {
  return trimTo(value, UTM_MAX);
}

export function utmFromUrl(value: string | null): Pick<DesignLeadAnalytics, "utmSource" | "utmMedium" | "utmCampaign"> {
  if (!value) return { utmSource: null, utmMedium: null, utmCampaign: null };
  try {
    const url = new URL(value);
    return {
      utmSource: sanitizeUtm(url.searchParams.get("utm_source")),
      utmMedium: sanitizeUtm(url.searchParams.get("utm_medium")),
      utmCampaign: sanitizeUtm(url.searchParams.get("utm_campaign")),
    };
  } catch {
    return { utmSource: null, utmMedium: null, utmCampaign: null };
  }
}

export function normalizeIp(value: string | null | undefined): string | null {
  if (!value) return null;
  let ip = value.trim();
  if (!ip) return null;
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (ip.includes("%")) ip = ip.slice(0, ip.indexOf("%"));
  return ip || null;
}

export function isPublicIp(value: string | null | undefined): boolean {
  const ip = normalizeIp(value);
  if (!ip) return false;
  if (ip === "127.0.0.1" || ip === "::1" || ip === "0.0.0.0") return false;
  if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^169\.254\./.test(ip) || /^127\./.test(ip)) return false;
  const matched = ip.match(/^172\.(\d+)\./);
  if (matched) {
    const second = Number(matched[1]);
    if (second >= 16 && second <= 31) return false;
  }
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return false;
  return true;
}

export function requestClientIp(req: DesignLeadRequestLike | null | undefined): string | null {
  const fromExpress = normalizeIp(req?.ip ?? null);
  if (fromExpress && isPublicIp(fromExpress)) return fromExpress;
  const realIp = normalizeIp(headerValue(req?.headers ?? null, "x-real-ip"));
  if (realIp && isPublicIp(realIp)) return realIp;
  const forwarded = headerValue(req?.headers ?? null, "x-forwarded-for");
  if (forwarded) {
    // Left-most entry is the original client when the platform appends.
    // Express `trust proxy` already prefers this chain for req.ip.
    const first = normalizeIp(forwarded.split(",")[0] ?? null);
    if (first && isPublicIp(first)) return first;
  }
  return fromExpress && isPublicIp(fromExpress) ? fromExpress : null;
}

function place(value: unknown, max = PLACE_MAX): string | null {
  return trimTo(value, max);
}

export async function lookupApproximateLocation(
  ip: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<ApproximateLocation> {
  const empty = { city: null, region: null, country: null };
  if (!ip || !isPublicIp(ip)) return empty;
  try {
    const response = await fetchImpl(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      headers: { accept: "application/json" },
    });
    if (!response.ok) return empty;
    const body = (await response.json()) as Record<string, unknown>;
    if (body.success === false) return empty;
    const regionCode = place(body.region_code, 64);
    const regionName = place(body.region, 64);
    const countryCode = place(body.country_code, 64);
    const countryName = place(body.country, 64);
    return {
      city: place(body.city),
      region: regionCode || regionName,
      country: countryCode || countryName,
    };
  } catch {
    return empty;
  }
}

export async function collectDesignLeadVisit(args: {
  req?: DesignLeadRequestLike | null;
  input?: DesignLeadVisitInput | null;
  fetchImpl?: typeof fetch;
}): Promise<DesignLeadAnalytics> {
  const headers = args.req?.headers ?? null;
  const headerReferer = sanitizeHttpUrl(headerValue(headers, "referer") ?? headerValue(headers, "referrer"));
  const landingPage = sanitizeHttpUrl(args.input?.landingPage) ?? headerReferer;
  const referrer = sanitizeHttpUrl(args.input?.referrer);
  const fromLanding = utmFromUrl(landingPage);
  const fromReferer = utmFromUrl(headerReferer);
  const ua = parseUserAgent(headerValue(headers, "user-agent"));
  const location = await lookupApproximateLocation(requestClientIp(args.req), args.fetchImpl ?? fetch);

  return {
    city: location.city,
    region: location.region,
    country: location.country,
    deviceType: ua.deviceType,
    browser: ua.browser,
    referrer,
    landingPage,
    utmSource: sanitizeUtm(args.input?.utmSource) ?? fromLanding.utmSource ?? fromReferer.utmSource,
    utmMedium: sanitizeUtm(args.input?.utmMedium) ?? fromLanding.utmMedium ?? fromReferer.utmMedium,
    utmCampaign: sanitizeUtm(args.input?.utmCampaign) ?? fromLanding.utmCampaign ?? fromReferer.utmCampaign,
  };
}

export function formatDesignLeadOwnerNotice(contactLine: string, analytics: DesignLeadAnalytics): string {
  const lines = [contactLine];
  const location = [analytics.city, analytics.region, analytics.country].filter(Boolean).join(", ");
  if (location) lines.push(`Location: ${location}`);
  const device = [analytics.deviceType, analytics.browser].filter(Boolean).join(" · ");
  if (device) lines.push(`Device: ${device}`);
  if (analytics.referrer) lines.push(`Referrer: ${analytics.referrer}`);
  if (analytics.landingPage) lines.push(`Landing page: ${analytics.landingPage}`);
  const campaign = [analytics.utmSource, analytics.utmMedium, analytics.utmCampaign].filter(Boolean).join(" / ");
  if (campaign) lines.push(`Campaign: ${campaign}`);
  return lines.join("\n");
}

export function mergeFirstTouchAnalytics(
  existing: DesignLeadAnalytics,
  incoming: DesignLeadAnalytics,
): DesignLeadAnalytics {
  const merged = { ...EMPTY_DESIGN_LEAD_ANALYTICS };
  for (const field of DESIGN_LEAD_ANALYTICS_FIELDS) {
    merged[field] = existing[field] ?? incoming[field] ?? null;
  }
  return merged;
}
