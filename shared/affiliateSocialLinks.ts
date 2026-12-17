// Affiliate storefront social profiles.
// One JSON field on affiliates.socialLinks is the source of truth.
// facebookUrl and instagramUrl are mirrored for older Customize Store saves.
// Profile URLs and public handles only — never passwords, tokens, or embed code.
// Pasted links are normalized: https is added when missing, http is upgraded,
// and @handles become the public profile URL where that URL is predictable.

export const AFFILIATE_SOCIAL_PLATFORMS = [
  "facebook",
  "instagram",
  "tiktok",
  "youtube",
  "pinterest",
  "x",
  "linkedin",
  "houzz",
  "google_business",
  "yelp",
  "nextdoor",
  "custom",
] as const;

export type AffiliateSocialPlatform = (typeof AFFILIATE_SOCIAL_PLATFORMS)[number];

export type AffiliateSocialLink = {
  id: string;
  platform: AffiliateSocialPlatform;
  label: string;
  url: string;
  handle: string | null;
  enabled: boolean;
  sortOrder: number;
};

export type PublicAffiliateSocialLink = {
  platform: AffiliateSocialPlatform;
  label: string;
  url: string;
};

export const SOCIAL_PLATFORM_LABELS: Record<AffiliateSocialPlatform, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  pinterest: "Pinterest",
  x: "X",
  linkedin: "LinkedIn",
  houzz: "Houzz",
  google_business: "Google Business Profile",
  yelp: "Yelp",
  nextdoor: "Nextdoor",
  custom: "Custom",
};

const MAX_SOCIAL_URL_LENGTH = 512;

const PLATFORM_HOSTS: Record<Exclude<AffiliateSocialPlatform, "custom">, string[]> = {
  facebook: ["facebook.com", "fb.com", "fb.me", "fb.watch"],
  instagram: ["instagram.com", "instagr.am"],
  tiktok: ["tiktok.com"],
  youtube: ["youtube.com", "youtu.be"],
  pinterest: ["pinterest.com", "pin.it"],
  x: ["x.com", "twitter.com"],
  linkedin: ["linkedin.com", "lnkd.in"],
  houzz: ["houzz.com"],
  google_business: ["g.page", "maps.app.goo.gl", "goo.gl", "google.com", "share.google", "g.co", "maps.google.com"],
  yelp: ["yelp.com", "yelp.to"],
  nextdoor: ["nextdoor.com"],
};

const SHORT_LINK_HOSTS = [
  "fb.me",
  "fb.watch",
  "instagr.am",
  "youtu.be",
  "pin.it",
  "lnkd.in",
  "yelp.to",
  "vm.tiktok.com",
  "vt.tiktok.com",
];

const HANDLE_PROFILE_URL: Partial<Record<AffiliateSocialPlatform, (handle: string) => string>> = {
  facebook: (handle) => `https://www.facebook.com/${handle}`,
  instagram: (handle) => `https://www.instagram.com/${handle}`,
  tiktok: (handle) => `https://www.tiktok.com/@${handle}`,
  youtube: (handle) => `https://www.youtube.com/@${handle}`,
  pinterest: (handle) => `https://www.pinterest.com/${handle}`,
  x: (handle) => `https://x.com/${handle}`,
  linkedin: (handle) => `https://www.linkedin.com/in/${handle}`,
  houzz: (handle) => `https://www.houzz.com/pro/${handle}`,
  yelp: (handle) => `https://www.yelp.com/biz/${handle}`,
  nextdoor: (handle) => `https://nextdoor.com/pages/${handle}`,
};

const EMBED_MARKUP = /<\s*\/?\s*(script|iframe)\b/i;
const SECRET_QUERY = /(?:^|[?&#])(?:password|passwd|token|access_token|secret|auth)=/i;
const HANDLE_CHARSET_MESSAGE = "Handles can only use letters, numbers, dots, underscores, and hyphens.";
const EMBED_CODE_MESSAGE = "That looks like embed code. Add it under Plugins & Add-ons → Custom widget code.";
const GOOGLE_DASHBOARD_MESSAGE = "That link opens your private Google dashboard, which customers can't see. Use Google Maps → Share → Copy link, then paste that public link here.";
const GOOGLE_SHARE_MESSAGE = "Paste a public Google Maps link. Use Google Maps → Share → Copy link.";
const GOOGLE_HANDLE_MESSAGE = "Google doesn't use an @handle here. Use Google Maps → Share → Copy link, then paste that public link.";
const INCOMPLETE_SHARE_MESSAGE = "That share link looks incomplete. Copy the full link from the share menu and paste it here.";
const CREDENTIALS_MESSAGE = "We only need your public profile link.";

export function isAffiliateSocialPlatform(value: string): value is AffiliateSocialPlatform {
  return (AFFILIATE_SOCIAL_PLATFORMS as readonly string[]).includes(value);
}

export function normalizeSocialHandle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/^@+/, "");
  if (!trimmed || trimmed.length > 80) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) return null;
  if (!/[A-Za-z0-9]/.test(trimmed)) return null;
  return trimmed;
}

function publicHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

function hostMatches(host: string, domains: readonly string[]): boolean {
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function isShortLinkHost(host: string): boolean {
  return hostMatches(host, SHORT_LINK_HOSTS);
}

function hasLinkSlug(pathname: string): boolean {
  return pathname.split("/").some((part) => part.length > 0);
}

function isLocalHost(host: string): boolean {
  return host === "localhost"
    || host.endsWith(".localhost")
    || host.endsWith(".local")
    || host === "0.0.0.0"
    || host === "::1"
    || host === "[::1]"
    || host.startsWith("127.");
}

function isGoogleDashboardHost(host: string): boolean {
  return host === "business.google.com" || host.endsWith(".business.google.com");
}

function isGoogleOwnedHost(host: string): boolean {
  return host === "google.com" || host.endsWith(".google.com")
    || host === "g.co" || host.endsWith(".g.co")
    || host === "goo.gl" || host.endsWith(".goo.gl")
    || host === "g.page" || host.endsWith(".g.page")
    || host === "share.google" || host.endsWith(".share.google");
}

function profileUrlFromHandle(platform: AffiliateSocialPlatform, handle: string): string | null {
  const build = HANDLE_PROFILE_URL[platform];
  return build ? build(handle) : null;
}

function unsupportedHandleMessage(platform: AffiliateSocialPlatform): string {
  if (platform === "google_business") return GOOGLE_HANDLE_MESSAGE;
  if (platform === "custom") return "Custom links need a public web address, such as https://example.com/your-page.";
  return `Paste a public ${SOCIAL_PLATFORM_LABELS[platform]} link.`;
}

function unreadableLinkMessage(platform: AffiliateSocialPlatform): string {
  if (platform === "google_business") return GOOGLE_SHARE_MESSAGE;
  if (platform === "custom") return "Enter a public https link, such as https://example.com/your-page.";
  return `Enter a public ${SOCIAL_PLATFORM_LABELS[platform]} link, a share link, or an @handle.`;
}

function tooLongMessage(platform: AffiliateSocialPlatform, value: string): string {
  const looksLikeGoogle = platform === "google_business"
    || /(?:business\.google\.com|share\.google|maps\.google|google\.com\/maps|goo\.gl|g\.page|(?:^|\/\/)g\.co\b)/i.test(value);
  if (looksLikeGoogle) {
    return "That Google link is too long to save. Use Google Maps → Share → Copy link, then paste the shorter link.";
  }
  return "That link is too long.";
}

function ensureScheme(value: string): string {
  if (value.startsWith("//")) return `https:${value}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  return `https://${value}`;
}

function isHandleAttempt(value: string): boolean {
  if (value.startsWith("@")) return !value.includes("://");
  return /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

function hasSecret(parsed: URL): boolean {
  return SECRET_QUERY.test(parsed.search) || SECRET_QUERY.test(parsed.hash);
}

function acceptGoogle(parsed: URL, host: string): { ok: true; url: string; handle: null } | { ok: false; message: string } {
  if (isGoogleDashboardHost(host)) return { ok: false, message: GOOGLE_DASHBOARD_MESSAGE };
  if (!isGoogleOwnedHost(host)) return { ok: false, message: GOOGLE_SHARE_MESSAGE };
  const path = parsed.pathname;
  const pathLower = path.toLowerCase();
  const slug = hasLinkSlug(path);
  const shortHost = host === "g.page" || host.endsWith(".g.page")
    || host === "share.google" || host.endsWith(".share.google")
    || host === "maps.app.goo.gl"
    || host === "g.co"
    || host === "goo.gl";
  if (shortHost && !slug) return { ok: false, message: INCOMPLETE_SHARE_MESSAGE };
  const mapsHost = host === "maps.google.com" || host.endsWith(".maps.google.com");
  const mapsPath = (host === "google.com" || host.endsWith(".google.com"))
    && (pathLower === "/maps" || pathLower.startsWith("/maps/"));
  const knowledgeShare = host === "g.co" && /^\/kgs\/[^/]+/i.test(path);
  const gooMaps = host === "goo.gl" && /^\/maps\/[^/]+/i.test(path);
  const pageShare = (host === "g.page" || host.endsWith(".g.page")) && slug;
  const appShare = host === "maps.app.goo.gl" && slug;
  const shareGoogle = (host === "share.google" || host.endsWith(".share.google")) && slug;
  if (mapsHost || mapsPath || knowledgeShare || gooMaps || pageShare || appShare || shareGoogle) {
    return { ok: true, url: parsed.href, handle: null };
  }
  return { ok: false, message: GOOGLE_SHARE_MESSAGE };
}

function acceptParsedUrl(
  platform: AffiliateSocialPlatform,
  parsed: URL,
): { ok: true; url: string; handle: null } | { ok: false; message: string } {
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, message: "Profile links must start with https." };
  }
  if (parsed.protocol === "http:") parsed.protocol = "https:";
  if (parsed.href.length > MAX_SOCIAL_URL_LENGTH) return { ok: false, message: tooLongMessage(platform, parsed.href) };
  if (parsed.username || parsed.password || hasSecret(parsed)) {
    return { ok: false, message: CREDENTIALS_MESSAGE };
  }
  const host = publicHost(parsed.hostname);
  if (!host || isLocalHost(host)) return { ok: false, message: "Enter a public https link." };
  if (isGoogleDashboardHost(host)) return { ok: false, message: GOOGLE_DASHBOARD_MESSAGE };
  if (platform === "google_business") return acceptGoogle(parsed, host);
  if (platform === "custom") {
    if (!host.includes(".")) return { ok: false, message: "Enter a public https link." };
    return { ok: true, url: parsed.href, handle: null };
  }
  if (!hostMatches(host, PLATFORM_HOSTS[platform])) {
    return { ok: false, message: `Use a public ${SOCIAL_PLATFORM_LABELS[platform]} link.` };
  }
  if (isShortLinkHost(host) && !hasLinkSlug(parsed.pathname)) {
    return { ok: false, message: INCOMPLETE_SHARE_MESSAGE };
  }
  return { ok: true, url: parsed.href, handle: null };
}

function validateHandle(
  platform: AffiliateSocialPlatform,
  raw: string,
): { ok: true; url: string; handle: string | null } | { ok: false; message: string } {
  const stripped = raw.replace(/^@+/, "");
  if (stripped.length > 80) return { ok: false, message: "That handle is too long." };
  const handle = normalizeSocialHandle(raw);
  if (!handle) return { ok: false, message: HANDLE_CHARSET_MESSAGE };
  const built = profileUrlFromHandle(platform, handle);
  if (!built) return { ok: false, message: unsupportedHandleMessage(platform) };
  const checked = validateSocialProfileUrl(platform, built);
  if (!checked.ok) return checked;
  return { ok: true, url: checked.url, handle };
}

export function validateSocialProfileUrl(
  platform: AffiliateSocialPlatform,
  raw: string,
): { ok: true; url: string; handle: string | null } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, message: "Enter the public profile link." };
  if (EMBED_MARKUP.test(trimmed)) return { ok: false, message: EMBED_CODE_MESSAGE };
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return { ok: false, message: unreadableLinkMessage(platform) };
  if (isHandleAttempt(trimmed)) return validateHandle(platform, trimmed);
  if (trimmed.length > MAX_SOCIAL_URL_LENGTH) return { ok: false, message: tooLongMessage(platform, trimmed) };
  const candidate = ensureScheme(trimmed);
  if (candidate.length > MAX_SOCIAL_URL_LENGTH) return { ok: false, message: tooLongMessage(platform, trimmed) };
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, message: unreadableLinkMessage(platform) };
  }
  return acceptParsedUrl(platform, parsed);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function readStoredSocialLinks(stored: unknown): AffiliateSocialLink[] | null {
  if (stored == null || stored === "") return null;
  if (typeof stored === "string") {
    try {
      return readStoredSocialLinks(JSON.parse(stored));
    } catch {
      return null;
    }
  }
  if (!Array.isArray(stored)) return null;
  const links: AffiliateSocialLink[] = [];
  stored.forEach((entry, index) => {
    const row = asRecord(entry);
    if (!row || typeof row.platform !== "string" || !isAffiliateSocialPlatform(row.platform)) return;
    const checked = typeof row.url === "string" ? validateSocialProfileUrl(row.platform, row.url) : { ok: false as const, message: "" };
    if (!checked.ok) return;
    if (!checked.url.trim()) return;
    const label = typeof row.label === "string" && row.label.trim()
      ? row.label.trim().slice(0, 40)
      : SOCIAL_PLATFORM_LABELS[row.platform];
    links.push({
      id: typeof row.id === "string" && /^[A-Za-z0-9:_-]{1,64}$/.test(row.id) ? row.id : `${row.platform}-${index}`,
      platform: row.platform,
      label,
      url: checked.url,
      handle: normalizeSocialHandle(row.handle),
      enabled: row.enabled !== false,
      sortOrder: typeof row.sortOrder === "number" && Number.isFinite(row.sortOrder) ? row.sortOrder : index,
    });
  });
  return links.sort((a, b) => a.sortOrder - b.sortOrder);
}

function legacyLink(platform: "facebook" | "instagram", url: string | null | undefined, sortOrder: number): AffiliateSocialLink | null {
  if (!url || !url.trim()) return null;
  const checked = validateSocialProfileUrl(platform, url);
  if (!checked.ok || !checked.url.trim()) return null;
  return {
    id: `legacy-${platform}`,
    platform,
    label: SOCIAL_PLATFORM_LABELS[platform],
    url: checked.url,
    handle: checked.handle,
    enabled: true,
    sortOrder,
  };
}

export function socialLinksFromLegacy(legacy?: {
  facebookUrl?: string | null;
  instagramUrl?: string | null;
}): AffiliateSocialLink[] {
  return [
    legacyLink("facebook", legacy?.facebookUrl, 0),
    legacyLink("instagram", legacy?.instagramUrl, 1),
  ].filter((link): link is AffiliateSocialLink => Boolean(link));
}

export function publicSocialLinks(
  stored: unknown,
  legacy?: { facebookUrl?: string | null; instagramUrl?: string | null },
): PublicAffiliateSocialLink[] {
  const storedLinks = readStoredSocialLinks(stored);
  const source = storedLinks ?? socialLinksFromLegacy(legacy);
  const seen = new Set<string>();
  return source
    .filter((link) => link.enabled && link.url.trim().length > 0)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter((link) => {
      const key = `${link.platform}:${link.url}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((link) => ({ platform: link.platform, label: link.label, url: link.url }))
    .filter((link) => link.url.trim().length > 0);
}

export function legacySocialColumns(links: AffiliateSocialLink[]): { facebookUrl: string | null; instagramUrl: string | null } {
  const facebook = links.find((link) => link.platform === "facebook" && link.enabled);
  const instagram = links.find((link) => link.platform === "instagram" && link.enabled);
  return {
    facebookUrl: facebook?.url ?? null,
    instagramUrl: instagram?.url ?? null,
  };
}

export function editorSocialLinks(
  stored: unknown,
  legacy?: { facebookUrl?: string | null; instagramUrl?: string | null },
): AffiliateSocialLink[] {
  const storedLinks = readStoredSocialLinks(stored);
  const base = storedLinks ?? socialLinksFromLegacy(legacy);
  const missing = AFFILIATE_SOCIAL_PLATFORMS.filter(
    (platform) => platform !== "custom" && !base.some((link) => link.platform === platform),
  ).map((platform, index) => ({
    id: `platform:${platform}`,
    platform,
    label: SOCIAL_PLATFORM_LABELS[platform],
    url: "",
    handle: null,
    enabled: true,
    sortOrder: base.length + index,
  }));
  return [...base, ...missing];
}

export type SocialLinkDraft = {
  id?: string;
  platform: AffiliateSocialPlatform;
  label?: string;
  url?: string;
  handle?: string | null;
  enabled?: boolean;
};

function handleFieldMessage(rawHandle: string): string {
  const stripped = rawHandle.replace(/^@+/, "");
  if (stripped.length > 80) return "That handle is too long.";
  return HANDLE_CHARSET_MESSAGE;
}

export function sanitizeSocialLinkDrafts(drafts: SocialLinkDraft[]): { ok: true; links: AffiliateSocialLink[] } | { ok: false; message: string } {
  if (drafts.length > 24) return { ok: false, message: "Save up to 24 profile links." };
  const links: AffiliateSocialLink[] = [];
  const ids = new Set<string>();
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index];
    const rawUrl = (draft.url ?? "").trim();
    const rawHandle = typeof draft.handle === "string" ? draft.handle.trim() : "";
    const handle = normalizeSocialHandle(draft.handle);
    if (!rawUrl && !rawHandle) continue;
    if (!rawUrl && rawHandle && !handle) return { ok: false, message: handleFieldMessage(rawHandle) };
    let url = rawUrl;
    if (!url && handle) {
      const built = profileUrlFromHandle(draft.platform, handle);
      if (!built) return { ok: false, message: unsupportedHandleMessage(draft.platform) };
      url = built;
    }
    const checked = validateSocialProfileUrl(draft.platform, url);
    if (!checked.ok) return { ok: false, message: checked.message };
    if (rawHandle && !handle) return { ok: false, message: handleFieldMessage(rawHandle) };
    const label = (draft.label ?? "").trim() || SOCIAL_PLATFORM_LABELS[draft.platform];
    if (draft.platform === "custom" && label === SOCIAL_PLATFORM_LABELS.custom) {
      return { ok: false, message: "Add a label for the custom link." };
    }
    let id = draft.id && /^[A-Za-z0-9:_-]{1,64}$/.test(draft.id) ? draft.id : `link-${index}`;
    while (ids.has(id)) id = `${id}-${index}`;
    ids.add(id);
    links.push({
      id,
      platform: draft.platform,
      label: label.slice(0, 40),
      url: checked.url,
      handle: handle ?? checked.handle,
      enabled: draft.enabled !== false,
      sortOrder: links.length,
    });
  }
  return { ok: true, links };
}

export function mergeLegacySocialColumns(
  stored: unknown,
  next: { facebookUrl?: string | null; instagramUrl?: string | null },
  previous?: { facebookUrl?: string | null; instagramUrl?: string | null },
): AffiliateSocialLink[] {
  const storedLinks = readStoredSocialLinks(stored);
  const base = (storedLinks ?? socialLinksFromLegacy(previous ?? next)).filter(
    (link) => link.platform !== "facebook" && link.platform !== "instagram",
  );
  const facebook = legacyLink("facebook", next.facebookUrl, 0);
  const instagram = legacyLink("instagram", next.instagramUrl, 1);
  const merged = [...(facebook ? [facebook] : []), ...(instagram ? [instagram] : []), ...base];
  return merged.map((link, index) => ({ ...link, sortOrder: index }));
}
