/** Where the Facebook and Instagram sign-in is kept: one hidden row, secrets encrypted. */
import { asc, eq } from "drizzle-orm";
import { affiliateResources } from "../../drizzle/schema";
import type { getDb } from "../db";
import type { SocialConnectionStored, SocialPageStored } from "@shared/affiliateResources";
import { SOCIAL_CONNECTION_CATEGORY, SOCIAL_HOUSE_OWNER, socialOwnerOf, type SocialConnectionView } from "@shared/socialPosts";
import { openSocialSecret, sealSocialSecret } from "./socialMetaCrypto";
import type { MetaApp, MetaPage } from "./metaGraph";

export type SocialDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

async function connectionRow(db: SocialDb) {
  const rows = await db.select().from(affiliateResources).where(eq(affiliateResources.category, SOCIAL_CONNECTION_CATEGORY)).orderBy(asc(affiliateResources.id));
  return rows.find((row) => socialOwnerOf(row.metaJson?.socialOwner) === SOCIAL_HOUSE_OWNER);
}

export async function readConnection(db: SocialDb): Promise<SocialConnectionStored> {
  return (await connectionRow(db))?.metaJson?.socialConnection ?? {};
}

export async function writeConnection(db: SocialDb, userId: number, next: SocialConnectionStored): Promise<void> {
  const row = await connectionRow(db);
  const metaJson = { socialOwner: SOCIAL_HOUSE_OWNER, socialConnection: next };
  if (row) await db.update(affiliateResources).set({ metaJson }).where(eq(affiliateResources.id, row.id));
  else await db.insert(affiliateResources).values({ type: "link", title: "Old Guys social sign-in", category: SOCIAL_CONNECTION_CATEGORY, metaJson, isPublished: false, uploadedBy: userId });
}

export const sealPage = ({ token, ...page }: MetaPage): SocialPageStored => ({ ...page, tokenEnc: sealSocialSecret(token) });

export function openApp(stored: SocialConnectionStored): MetaApp | null {
  return stored.appId && stored.secretEnc ? { appId: stored.appId, secret: openSocialSecret(stored.secretEnc) } : null;
}

export function openPage(stored: SocialConnectionStored): MetaPage | null {
  if (!stored.page) return null;
  const { tokenEnc, connectedAt: _at, ...page } = stored.page;
  return { ...page, token: openSocialSecret(tokenEnc) };
}

/** What the browser may see. Never a secret or a token, not even encrypted. */
export function connectionView(stored: SocialConnectionStored): SocialConnectionView {
  return {
    appId: stored.appId ?? "",
    hasSecret: Boolean(stored.secretEnc),
    connected: stored.page ? { pageName: stored.page.pageName, instagramName: stored.page.instagramName, connectedAt: stored.page.connectedAt } : null,
    choices: (stored.choices ?? []).map(({ pageId, pageName, instagramName }) => ({ pageId, pageName, instagramName })),
    autoPost: Boolean(stored.page && stored.autoSince),
  };
}
