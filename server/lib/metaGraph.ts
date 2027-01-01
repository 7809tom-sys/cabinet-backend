/** The few Facebook Graph API calls the Social Media tab needs. */
import { createHmac } from "node:crypto";

export const META_VERSION = "v26.0";
export const META_GRAPH = `https://graph.facebook.com/${META_VERSION}`;
export const META_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish"];

/** definite: the site answered no, so nothing went out. Otherwise nobody knows. */
export class MetaError extends Error {
  constructor(message: string, readonly definite: boolean) { super(message); }
}

export type MetaApp = { appId: string; secret: string };
export type MetaPage = { pageId: string; pageName: string; token: string; instagramId: string | null; instagramName: string | null };
export type MetaMedia = { url: string; kind: "image" | "video" };
type Json = Record<string, any>;

function friendly(error: Json): string {
  const code = Number(error?.code);
  if (code === 190) return "The Facebook sign-in has ended. Click Connect again.";
  if (code === 10 || (code >= 200 && code < 300)) return "Facebook says this app is not allowed to post to that page. Click Connect again and allow everything it asks for.";
  if (code === 4 || code === 17 || code === 32 || code === 613) return "Facebook says there were too many posts for now. Try again later.";
  return String(error?.error_user_msg || error?.message || "The site did not accept it.").slice(0, 300);
}

export async function metaCall(method: "GET" | "POST", path: string, params: Record<string, string>, token?: string, secret?: string): Promise<Json> {
  const form = new URLSearchParams(params);
  if (token) form.set("access_token", token);
  if (token && secret) form.set("appsecret_proof", createHmac("sha256", secret).update(token).digest("hex"));
  let response: Response;
  let json: Json;
  try {
    const signal = AbortSignal.timeout(120_000);
    response = method === "GET" ? await fetch(`${META_GRAPH}${path}?${form}`, { signal }) : await fetch(`${META_GRAPH}${path}`, { method, body: form, signal });
    json = (await response.json()) as Json;
  } catch {
    throw new MetaError("The site did not answer.", false);
  }
  if (json?.error) throw new MetaError(friendly(json.error), response.status < 500 && !json.error.is_transient);
  if (!response.ok) throw new MetaError("The site did not answer properly.", response.status < 500);
  return json;
}

export function metaLoginUrl(appId: string, redirectUri: string, state: string): string {
  const query = new URLSearchParams({ client_id: appId, redirect_uri: redirectUri, state, response_type: "code", scope: META_SCOPES.join(",") });
  return `https://www.facebook.com/${META_VERSION}/dialog/oauth?${query}`;
}

/** Trades the sign-in code for page tokens. Page tokens from a long-lived sign-in have no end date. */
export async function metaPagesFromCode(app: MetaApp, code: string, redirectUri: string): Promise<MetaPage[]> {
  const base = { client_id: app.appId, client_secret: app.secret };
  const short = await metaCall("GET", "/oauth/access_token", { ...base, redirect_uri: redirectUri, code });
  const long = await metaCall("GET", "/oauth/access_token", { ...base, grant_type: "fb_exchange_token", fb_exchange_token: String(short.access_token) });
  const list = await metaCall("GET", "/me/accounts", { fields: "id,name,access_token,instagram_business_account{id,username}", limit: "100" }, String(long.access_token), app.secret);
  return ((list.data ?? []) as Json[]).filter((page) => page.id && page.access_token).map((page) => ({
    pageId: String(page.id),
    pageName: String(page.name ?? "Page"),
    token: String(page.access_token),
    instagramId: page.instagram_business_account?.id ? String(page.instagram_business_account.id) : null,
    instagramName: page.instagram_business_account?.username ? String(page.instagram_business_account.username) : null,
  }));
}

/** The web address of a finished post, when the site gives one. Never fails the post. */
async function link(id: string, field: "permalink_url" | "permalink", page: MetaPage, secret: string): Promise<string | null> {
  try {
    const url = (await metaCall("GET", `/${id}`, { fields: field }, page.token, secret))[field];
    if (typeof url !== "string") return null;
    const full = url.startsWith("/") ? `https://www.facebook.com${url}` : url;
    return full.startsWith("https://") ? full : null;
  } catch {
    return null;
  }
}

export async function sendToFacebook(page: MetaPage, secret: string, text: string, media: MetaMedia | null): Promise<string | null> {
  const sent = media?.kind === "video"
    ? await metaCall("POST", `/${page.pageId}/videos`, { file_url: media.url, description: text }, page.token, secret)
    : media
      ? await metaCall("POST", `/${page.pageId}/photos`, { url: media.url, caption: text }, page.token, secret)
      : await metaCall("POST", `/${page.pageId}/feed`, { message: text }, page.token, secret);
  const id = String(sent.post_id ?? sent.id ?? "");
  if (!id) throw new MetaError("Facebook did not say whether it went out.", false);
  return link(id, "permalink_url", page, secret);
}

export async function sendToInstagram(page: MetaPage, secret: string, text: string, media: MetaMedia | null, waitMs = 5_000): Promise<string | null> {
  if (!page.instagramId) throw new MetaError("No Instagram business account is linked to that Facebook page.", true);
  if (!media) throw new MetaError("Instagram needs a picture or a video.", true);
  if (text.length > 2200) throw new MetaError("Instagram allows 2,200 letters. Shorten the words.", true);
  // Nothing shows on Instagram until the last step, so a problem before it is always safe to retry.
  let container: string;
  try {
    const made = await metaCall("POST", `/${page.instagramId}/media`, {
      caption: text,
      ...(media.kind === "video" ? { media_type: "REELS", video_url: media.url } : { image_url: media.url }),
    }, page.token, secret);
    container = String(made.id);
    for (let turn = 0; ; turn += 1) {
      const status = await metaCall("GET", `/${container}`, { fields: "status_code,status" }, page.token, secret);
      if (status.status_code === "FINISHED") break;
      if (status.status_code === "ERROR" || status.status_code === "EXPIRED") throw new MetaError(`Instagram could not use that file. ${String(status.status ?? "").slice(0, 200)}`.trim(), true);
      if (turn >= 90) throw new MetaError("Instagram took too long to get the file ready.", true);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  } catch (error) {
    throw new MetaError(error instanceof Error ? error.message : "Instagram did not take it.", true);
  }
  const sent = await metaCall("POST", `/${page.instagramId}/media_publish`, { creation_id: container }, page.token, secret);
  return link(String(sent.id), "permalink", page, secret);
}
