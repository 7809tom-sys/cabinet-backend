/**
 * The Social Media tab. Posts are the "social" rows that already live in
 * affiliate_resources; the plan for each one sits in that row's metaJson, so
 * there is no second store and no migration.
 *
 * Nothing here sends a post. A post counts as posted only after a person says
 * they posted it, so the screen can never claim something went out that did not.
 */
import { SOCIAL_PLATFORM_LABELS, type AffiliateSocialLink, type AffiliateSocialPlatform } from "./affiliateSocialLinks";

export const SOCIAL_POST_CATEGORY = "old-guys-social";
export const SOCIAL_QUESTION_CATEGORY = "old-guys-social-questions";
export const SOCIAL_SETTINGS_CATEGORY = "old-guys-social-settings";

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
  category === SOCIAL_SETTINGS_CATEGORY || category === SOCIAL_QUESTION_CATEGORY;

export function questionPostText(question: string, answer: string): string {
  return [question.trim(), answer.trim(), SOCIAL_CLOSING_LINE].filter(Boolean).join("\n\n");
}

export const SOCIAL_POST_PLATFORMS = [
  "facebook", "instagram", "nextdoor", "tiktok", "youtube", "pinterest", "google_business", "linkedin", "x",
] as const satisfies readonly AffiliateSocialPlatform[];
export type SocialPostPlatform = (typeof SOCIAL_POST_PLATFORMS)[number];

export type SocialPostedRecord = { platform: SocialPostPlatform; postedAt: string; url: string | null };
export type SocialPostPlan = {
  platforms: SocialPostPlatform[];
  /** When it should go out, as an ISO time. Null means any time after approval. */
  scheduledAt: string | null;
  approvedAt: string | null;
  posted: SocialPostedRecord[];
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
  };
}

export function socialPlatformsLeft(plan: SocialPostPlan): SocialPostPlatform[] {
  return plan.platforms.filter((platform) => !plan.posted.some((entry) => entry.platform === platform));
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
