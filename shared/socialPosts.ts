/**
 * The Social Media tab. Posts are the "social" rows that already live in
 * affiliate_resources; the plan for each one sits in that row's metaJson, so
 * there is no second store and no migration.
 *
 * Facebook and Instagram posts can be sent once those pages are connected. A post
 * counts as posted only when the site confirmed it or a person says they posted it.
 */
import { SOCIAL_PLATFORM_LABELS, type AffiliateSocialLink, type AffiliateSocialPlatform } from "./affiliateSocialLinks";

export const SOCIAL_POST_CATEGORY = "old-guys-social";
export const SOCIAL_QUESTION_CATEGORY = "old-guys-social-questions";
export const SOCIAL_SETTINGS_CATEGORY = "old-guys-social-settings";
export const SOCIAL_CONNECTION_CATEGORY = "old-guys-social-connection";

/** Rows are keyed by owner so an affiliate can have their own tab later. No owner means the main site. */
export const SOCIAL_HOUSE_OWNER = "old-guys";
export const socialOwnerOf = (owner: string | null | undefined): string => owner || SOCIAL_HOUSE_OWNER;

/** Every question post ends with this. */
export const SOCIAL_CLOSING_LINE = "Do you have any other questions for us?";
export const SOCIAL_QUESTION_MAX = 255;

export type SocialQuestionInfo = {
  /** Who asked, or where, in the admin's own words. */
  from: string | null;
  approvedAt: string | null;
  /** Kept for the public Knowledge University. Counts only while the answer is approved. */
  forUniversity: boolean;
};

/** Hidden rows of this tab that must never show up among the affiliate resources. */
export const isHiddenSocialCategory = (category: string): boolean =>
  category === SOCIAL_SETTINGS_CATEGORY || category === SOCIAL_QUESTION_CATEGORY || category === SOCIAL_CONNECTION_CATEGORY;

export function questionPostText(question: string, answer: string): string {
  return [question.trim(), answer.trim(), SOCIAL_CLOSING_LINE].filter(Boolean).join("\n\n");
}

export const SOCIAL_POST_PLATFORMS = [
  "facebook", "instagram", "nextdoor", "tiktok", "youtube", "pinterest", "google_business", "linkedin", "x",
] as const satisfies readonly AffiliateSocialPlatform[];
export type SocialPostPlatform = (typeof SOCIAL_POST_PLATFORMS)[number];

export type SocialPostedRecord = { platform: SocialPostPlatform; postedAt: string; url: string | null };
/** The sites this website can send to by itself, once connected. */
export const SOCIAL_SENDABLE = ["facebook", "instagram"] as const satisfies readonly SocialPostPlatform[];
export type SocialSendable = (typeof SOCIAL_SENDABLE)[number];
export const isSocialSendable = (platform: string): platform is SocialSendable => (SOCIAL_SENDABLE as readonly string[]).includes(platform);
/** maybeSent: the site never answered, so somebody has to look before trying again. */
export type SocialSendFailure = { at: string; message: string; maybeSent: boolean };
/** A scheduled post more than this late waits for a person. */
export const SOCIAL_LATEST_MS = 24 * 60 * 60 * 1000;
/** A send with no result after this long was cut off. */
export const SOCIAL_SEND_STUCK_MS = 20 * 60 * 1000;

export type SocialConnectionView = {
  appId: string;
  hasSecret: boolean;
  connected: { pageName: string; instagramName: string | null; connectedAt: string } | null;
  /** Pages from the last sign-in, waiting for a person to pick one. */
  choices: Array<{ pageId: string; pageName: string; instagramName: string | null }>;
  autoPost: boolean;
};

export type SocialPostPlan = {
  platforms: SocialPostPlatform[];
  /** When it should go out, as an ISO time. Null means any time after approval. */
  scheduledAt: string | null;
  approvedAt: string | null;
  posted: SocialPostedRecord[];
  /** When a send was started. Stays after success, so the same post can never go out twice. */
  sending?: Partial<Record<SocialSendable, string>>;
  failed?: Partial<Record<SocialSendable, SocialSendFailure>>;
};
export type SocialPostState = "draft" | "scheduled" | "ready" | "posted";

/** One post every so many days, at one time of day. */
export type SocialCadence = { everyDays: number; time: string };
export const DEFAULT_SOCIAL_CADENCE: SocialCadence = { everyDays: 2, time: "09:00" };

export type SocialSettings = { links: AffiliateSocialLink[]; cadence: SocialCadence };

export const socialPlatformLabel = (platform: SocialPostPlatform): string => SOCIAL_PLATFORM_LABELS[platform];

const isoOrNull = (value: unknown): string | null =>
  typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;

/** Older social posts have no plan yet. They read as drafts. */
export function readSocialPostPlan(value: unknown): SocialPostPlan {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof SocialPostPlan, unknown>>;
  const pick = <T,>(source: unknown, read: (entry: unknown) => T | null) => {
    const found = SOCIAL_SENDABLE.flatMap((platform) => {
      const entry = read((source as Record<string, unknown> | null | undefined)?.[platform]);
      return entry ? [[platform, entry] as const] : [];
    });
    return found.length ? (Object.fromEntries(found) as Partial<Record<SocialSendable, T>>) : undefined;
  };
  const sending = pick(raw.sending, isoOrNull);
  const failed = pick(raw.failed, (entry) => {
    const failure = entry as Partial<SocialSendFailure> | null | undefined;
    return isoOrNull(failure?.at) ? { at: failure!.at!, message: String(failure!.message ?? ""), maybeSent: failure!.maybeSent === true } : null;
  });
  const known = (platform: unknown): platform is SocialPostPlatform => (SOCIAL_POST_PLATFORMS as readonly unknown[]).includes(platform);
  return {
    platforms: Array.isArray(raw.platforms) ? Array.from(new Set(raw.platforms.filter(known))) : [],
    scheduledAt: isoOrNull(raw.scheduledAt),
    approvedAt: isoOrNull(raw.approvedAt),
    posted: Array.isArray(raw.posted)
      ? raw.posted.flatMap((entry) => {
          const record = entry as Partial<SocialPostedRecord> | null;
          const postedAt = isoOrNull(record?.postedAt);
          return record && known(record.platform) && postedAt
            ? [{ platform: record.platform, postedAt, url: typeof record.url === "string" ? record.url : null }]
            : [];
        })
      : [],
    ...(sending ? { sending } : {}),
    ...(failed ? { failed } : {}),
  };
}

export function socialPlatformsLeft(plan: SocialPostPlan): SocialPostPlatform[] {
  return plan.platforms.filter((platform) => !plan.posted.some((entry) => entry.platform === platform));
}

/** Being sent now, or cut off part way through. Null when neither. */
export function socialSendProgress(plan: SocialPostPlan, platform: SocialPostPlatform, now: Date = new Date()): "sending" | "stuck" | null {
  const started = isSocialSendable(platform) ? plan.sending?.[platform] : undefined;
  if (!started || plan.posted.some((entry) => entry.platform === platform)) return null;
  return now.getTime() - Date.parse(started) > SOCIAL_SEND_STUCK_MS ? "stuck" : "sending";
}

/**
 * The sites a scheduled post should go to by itself right now. Only approved, only
 * when its time has come since automatic posting was turned on, never a day late,
 * and never again after a try that did not work.
 */
export function socialAutoSendNow(plan: SocialPostPlan, since: string | null, now: Date = new Date()): SocialSendable[] {
  if (!plan.approvedAt || !plan.scheduledAt || !since) return [];
  const due = Date.parse(plan.scheduledAt);
  if (due > now.getTime() || due < Date.parse(since) || now.getTime() - due > SOCIAL_LATEST_MS) return [];
  return socialPlatformsLeft(plan).filter(isSocialSendable).filter((platform) => !plan.sending?.[platform] && !plan.failed?.[platform]);
}

/** "ready" means approved and due: somebody still has to post it. */
export function socialPostState(plan: SocialPostPlan, now: Date = new Date()): SocialPostState {
  if (plan.platforms.length > 0 && socialPlatformsLeft(plan).length === 0) return "posted";
  if (!plan.approvedAt) return "draft";
  return plan.scheduledAt && Date.parse(plan.scheduledAt) > now.getTime() ? "scheduled" : "ready";
}

/** The next open turn: so many days after the latest planned post, never in the past. */
export function nextSocialSlot(plans: readonly SocialPostPlan[], cadence: SocialCadence, now: Date = new Date()): Date {
  const [hours, minutes] = cadence.time.split(":").map(Number);
  const at = (day: Date, addDays: number) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate() + addDays, hours, minutes);
  const latest = Math.max(...plans.map((plan) => (plan.scheduledAt ? Date.parse(plan.scheduledAt) : -Infinity)));
  let slot = Number.isFinite(latest) ? at(new Date(latest), cadence.everyDays) : at(now, 0);
  while (slot.getTime() <= now.getTime()) slot = at(slot, 1);
  return slot;
}

export function socialPostText(body: string | null | undefined, hashtags: readonly string[] | null | undefined): string {
  const tags = (hashtags ?? []).map((tag) => `#${tag.replace(/^#+/, "").replace(/\s+/g, "")}`).filter((tag) => tag.length > 1);
  return [(body ?? "").trim(), tags.join(" ")].filter(Boolean).join("\n\n");
}
