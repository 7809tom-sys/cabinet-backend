/** Sends approved posts to Facebook and Instagram, at most once each. */
import { and, eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { affiliateResources } from "../../drizzle/schema";
import { getDb } from "../db";
import { storageFetchObject, storageGetSignedUrl, storagePut } from "../storage";
import { AFFILIATE_RESOURCE_FILE_PREFIX } from "@shared/affiliateResources";
import { SOCIAL_HOUSE_OWNER, readSocialPostPlan, socialAutoSendNow, socialOwnerOf, socialPostText, type SocialPostPlan, type SocialSendable } from "@shared/socialPosts";
import { MetaError, sendToFacebook, sendToInstagram, type MetaMedia, type MetaPage } from "./metaGraph";
import { openApp, openPage, readConnection, type SocialDb } from "./socialConnection";

type Row = typeof affiliateResources.$inferSelect;
type Sender = { page: MetaPage; secret: string };

export async function loadSender(db: SocialDb): Promise<Sender | null> {
  const stored = await readConnection(db);
  const app = openApp(stored);
  const page = openPage(stored);
  return app && page ? { page, secret: app.secret } : null;
}

/**
 * Takes the post for one site. The database only lets one server win, and the mark
 * stays, so a restart, a second click or a second server can never post it twice.
 */
export async function claimSend(db: SocialDb, row: Row, platform: SocialSendable, now = new Date()): Promise<boolean> {
  const plan = readSocialPostPlan(row.metaJson?.socialPost);
  if (!plan.approvedAt || plan.sending?.[platform] || plan.posted.some((entry) => entry.platform === platform)) return false;
  const next: SocialPostPlan = { ...plan, sending: { ...plan.sending, [platform]: now.toISOString() } };
  const [result] = await db.update(affiliateResources).set({ metaJson: { ...row.metaJson, socialPost: next } }).where(and(
    eq(affiliateResources.id, row.id),
    sql`JSON_EXTRACT(${affiliateResources.metaJson}, ${`$.socialPost.sending.${platform}`}) IS NULL`,
    sql`JSON_UNQUOTE(JSON_EXTRACT(${affiliateResources.metaJson}, '$.socialPost.approvedAt')) = ${plan.approvedAt}`,
  ));
  return (result as { affectedRows?: number }).affectedRows === 1;
}

async function finish(db: SocialDb, id: number, change: (plan: SocialPostPlan) => SocialPostPlan) {
  const [row] = await db.select().from(affiliateResources).where(eq(affiliateResources.id, id)).limit(1);
  if (row) await db.update(affiliateResources).set({ metaJson: { ...row.metaJson, socialPost: change(readSocialPostPlan(row.metaJson?.socialPost)) } }).where(eq(affiliateResources.id, id));
}

async function mediaFor(row: Row, platform: SocialSendable): Promise<MetaMedia | null> {
  if (!row.fileKey) return null;
  if (row.mimeType?.startsWith("video/")) {
    if (platform === "instagram" && row.mimeType !== "video/mp4") throw new MetaError("Instagram needs an MP4 video.", true);
    return { kind: "video", url: await storageGetSignedUrl(row.fileKey, 3600) };
  }
  if (platform === "facebook" || row.mimeType === "image/jpeg") return { kind: "image", url: await storageGetSignedUrl(row.fileKey, 3600) };
  // Instagram only takes JPEG pictures.
  const file = await storageFetchObject(row.fileKey);
  if (!file.ok) throw new Error("The picture could not be read.");
  const jpeg = await sharp(Buffer.from(await file.arrayBuffer())).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer();
  const saved = await storagePut(`${AFFILIATE_RESOURCE_FILE_PREFIX}files/instagram_${row.id}_${Date.now()}.jpg`, jpeg, "image/jpeg");
  return { kind: "image", url: await storageGetSignedUrl(saved.key, 3600) };
}

/** Call only after claimSend said yes. Always writes down what happened. */
export async function sendClaimed(db: SocialDb, row: Row, platform: SocialSendable, sender: Sender): Promise<void> {
  const text = socialPostText(row.body, row.metaJson?.hashtags);
  let asked = false;
  try {
    const media = await mediaFor(row, platform);
    asked = true;
    const url = await (platform === "facebook" ? sendToFacebook : sendToInstagram)(sender.page, sender.secret, text, media);
    await finish(db, row.id, (plan) => ({
      ...plan,
      posted: [...plan.posted.filter((entry) => entry.platform !== platform), { platform, postedAt: new Date().toISOString(), url }],
    }));
  } catch (error) {
    const maybeSent = asked && !(error instanceof MetaError && error.definite);
    const message = error instanceof MetaError ? error.message : "Something went wrong on our side.";
    console.error("[social] send failed", { id: row.id, platform, maybeSent, message });
    await finish(db, row.id, (plan) => ({ ...plan, failed: { ...plan.failed, [platform]: { at: new Date().toISOString(), message, maybeSent } } }));
  }
}

/** Every few minutes: send approved posts whose time has come. Off until a person turns it on. */
export async function runScheduledSocialPosts(now = new Date()): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const since = (await readConnection(db)).autoSince ?? null;
  if (!since) return 0;
  const sender = await loadSender(db);
  if (!sender) return 0;
  const rows = (await db.select().from(affiliateResources).where(eq(affiliateResources.type, "social"))).filter((row) => socialOwnerOf(row.metaJson?.socialOwner) === SOCIAL_HOUSE_OWNER);
  let sent = 0;
  for (const { id } of rows.filter((row) => socialAutoSendNow(readSocialPostPlan(row.metaJson?.socialPost), since, now).length > 0)) {
    for (const platform of ["facebook", "instagram"] as const) {
      const [fresh] = await db.select().from(affiliateResources).where(eq(affiliateResources.id, id)).limit(1);
      if (!fresh || !socialAutoSendNow(readSocialPostPlan(fresh.metaJson?.socialPost), since, now).includes(platform)) continue;
      if (!(await claimSend(db, fresh, platform, now))) continue;
      await sendClaimed(db, fresh, platform, sender);
      sent += 1;
    }
  }
  return sent;
}
