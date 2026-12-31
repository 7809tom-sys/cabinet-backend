import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getDbMock } = vi.hoisted(() => ({ getDbMock: vi.fn() }));
vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn() }));
vi.mock("./_core/env", async (original) => { const real = await original<any>(); return { ...real, ENV: { ...real.ENV, cookieSecret: "test-secret" } }; });
vi.mock("./lib/affiliateAccess", () => ({ resolveAffiliateAccess: async () => ({ affiliateId: 1 }) }));
vi.mock("./storage", () => ({
  storagePut: vi.fn(async (key: string) => ({ key, url: key })),
  storageGetSignedUrl: vi.fn(async (key: string) => `https://files.example/${key}`),
  storageFetchObject: vi.fn(async () => { const sharp = (await import("sharp")).default; return new Response(new Uint8Array(await sharp({ create: { width: 4, height: 5, channels: 4, background: "#0000" } }).png().toBuffer())); }),
}));

import { MySqlDialect } from "drizzle-orm/mysql-core";
import { metaPagesFromCode } from "./lib/metaGraph";
import { runScheduledSocialPosts } from "./lib/socialSender";
import { openSocialSecret, sealSocialSecret } from "./lib/socialMetaCrypto";
import { socialPostsRouter } from "./routers/socialPosts";
import { affiliateResourcesRouter } from "./routers/affiliateResources";
import { SOCIAL_CONNECTION_CATEGORY } from "../shared/socialPosts";

let rows: any[];
let graph: Array<{ method: string; path: string; body: Record<string, string> }>;
let answer: (path: string, method: string) => any;

function fakeDb() {
  const query = (where: any) => new MySqlDialect().sqlToQuery(where);
  const match = (where: any) => {
    const { sql, params } = query(where);
    const claim = params.find((entry) => String(entry).startsWith("$.socialPost.sending."));
    return rows.filter((row) => (row.id === params[0] || row.category === params[0] || row.type === params[0])
      && (!sql.includes("JSON_EXTRACT") || (!row.metaJson?.socialPost?.sending?.[String(claim).split(".").pop()!] && params.includes(row.metaJson.socialPost.approvedAt))));
  };
  const result = (list: any[]) => { const copy = structuredClone(list); return Object.assign(Promise.resolve(copy), { orderBy: async () => copy, limit: async () => copy }); };
  return {
    select: () => ({ from: () => ({ orderBy: async () => structuredClone(rows), where: (where: any) => result(match(where)) }) }),
    update: () => ({ set: (values: any) => ({ where: async (where: any) => { const hit = match(where); hit.forEach((row) => Object.assign(row, structuredClone(values))); return [{ affectedRows: hit.length }]; } }) }),
    insert: () => ({ values: async (values: any) => { rows.push({ id: rows.length + 1, fileKey: null, body: null, ...structuredClone(values) }); return [{ insertId: rows.length }]; } }),
  };
}
const caller = socialPostsRouter.createCaller({ user: { id: 1, email: "a@b.c", role: "admin" } } as never);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const plan = (extra: object = {}) => ({ platforms: ["facebook", "instagram"], scheduledAt: ago(5), approvedAt: ago(60), posted: [], ...extra });
const addPost = (extra: object = {}, row: object = {}) => { rows.push({ id: rows.length + 1, type: "social", category: "x", title: "T", body: "Measure twice.", fileKey: "a/p.png", mimeType: "image/png", metaJson: { hashtags: ["kitchen"], socialPost: plan(extra) }, isPublished: false, ...row }); return rows.at(-1); };
const connect = (autoSince: string | null = ago(120)) => rows.push({
  id: 1, type: "link", category: SOCIAL_CONNECTION_CATEGORY, title: "c", metaJson: { socialConnection: {
    appId: "12345", secretEnc: sealSocialSecret("shh"), autoSince,
    page: { pageId: "77", pageName: "Old Guys Cabinetry", tokenEnc: sealSocialSecret("page-token"), instagramId: "88", instagramName: "oldguys", connectedAt: ago(200) },
  } },
});
const published = () => graph.filter((call) => call.method === "POST" && /photos|feed|videos|media_publish/.test(call.path)).map((call) => call.path);

beforeEach(() => {
  rows = []; graph = [];
  getDbMock.mockResolvedValue(fakeDb());
  answer = (path) => path.includes("/media") ? { id: "9" } : path === "/9" ? { status_code: "FINISHED", permalink: "https://www.instagram.com/p/x" } : { id: "5", post_id: "77_5", permalink_url: "https://www.facebook.com/77_5" };
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: any = {}) => {
    const url = new URL(input); const path = url.pathname.replace(/^\/v[\d.]+/, ""); const method = init.method ?? "GET";
    graph.push({ method, path, body: Object.fromEntries(init.body ?? url.searchParams) });
    const reply = answer(path, method);
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply), { status: reply.error ? 400 : 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("sending social posts", () => {
  it("sends a due, approved post to both sites once, with a JPEG for Instagram", async () => {
    connect(); const post = addPost();
    expect(await runScheduledSocialPosts()).toBe(2);
    expect(published()).toEqual(["/77/photos", "/88/media_publish"]);
    const photo = graph.find((call) => call.path === "/77/photos")!.body;
    expect(photo).toMatchObject({ caption: "Measure twice.\n\n#kitchen", url: "https://files.example/a/p.png", access_token: "page-token", appsecret_proof: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(graph.find((call) => call.path === "/88/media")!.body.image_url).toMatch(/\.jpg$/);
    expect(post.metaJson.socialPost.posted.map((entry: any) => [entry.platform, entry.url])).toEqual([["facebook", "https://www.facebook.com/77_5"], ["instagram", "https://www.instagram.com/p/x"]]);
    expect(await runScheduledSocialPosts()).toBe(0);
    await expect(caller.sendNow({ id: post.id, platform: "facebook", tryAgain: true })).rejects.toThrow(/already posted/);
    expect(published()).toHaveLength(2);
  });

  it("two servers at the same moment still post once", async () => {
    connect(); addPost();
    await Promise.all([runScheduledSocialPosts(), runScheduledSocialPosts()]);
    expect(published().sort()).toEqual(["/77/photos", "/88/media_publish"]);
  });

  it("sends nothing that is off, unapproved, early, undated, from before it was on, or a day late", async () => {
    connect(null); addPost();
    expect(await runScheduledSocialPosts()).toBe(0);
    rows = []; connect(ago(60 * 48));
    addPost({ approvedAt: null }); addPost({ scheduledAt: ago(-30) }); addPost({ scheduledAt: null }); addPost({ scheduledAt: ago(60 * 25) }); addPost({ scheduledAt: ago(60 * 50) });
    addPost({}, { metaJson: { socialOwner: "affiliate:7", socialPost: plan() } });
    expect(await runScheduledSocialPosts()).toBe(0);
    expect(graph).toEqual([]);
  });

  it("does not try again by itself after a no, and lets a person try again", async () => {
    connect(); const post = addPost({ platforms: ["facebook"] });
    answer = () => ({ error: { code: 190, message: "x" } });
    await runScheduledSocialPosts(); await runScheduledSocialPosts();
    expect(published()).toHaveLength(1);
    expect(post.metaJson.socialPost.failed.facebook).toMatchObject({ maybeSent: false, message: expect.stringContaining("Connect again") });
    answer = () => ({ id: "5" });
    await expect(caller.sendNow({ id: post.id, platform: "facebook" })).rejects.toThrow(/tried before/);
    await caller.sendNow({ id: post.id, platform: "facebook", tryAgain: true });
    await vi.waitFor(() => expect(post.metaJson.socialPost.posted).toHaveLength(1));
  });

  it("says it may have gone out when Facebook never answers, even after an edit", async () => {
    connect(); const post = addPost({ platforms: ["facebook"] });
    answer = () => new Error("timeout");
    await runScheduledSocialPosts();
    expect(post.metaJson.socialPost.failed.facebook.maybeSent).toBe(true);
    await caller.savePost({ id: post.id, title: "T", body: "New", hashtags: [], platforms: ["facebook"], scheduledAt: ago(1) });
    await caller.setApproved({ id: post.id, approved: true });
    expect(await runScheduledSocialPosts()).toBe(0);
  });

  it("will not edit a post while it is going out", async () => {
    const post = addPost({ sending: { facebook: ago(1) } });
    await expect(caller.setApproved({ id: post.id, approved: false })).rejects.toThrow(/going out right now/);
  });
});

describe("the Facebook connection", () => {
  it("reads every page the sign-in allows", async () => {
    answer = (path) => path === "/me/accounts" ? { data: [{ id: "1", name: "First Class Flooring", access_token: "a" }, { id: "2", name: "Old Guys", access_token: "b", instagram_business_account: { id: "3", username: "og" } }] } : { access_token: "t" };
    expect(await metaPagesFromCode({ appId: "1", secret: "s" }, "code", "https://x/cb")).toMatchObject([{ pageName: "First Class Flooring", instagramId: null }, { pageName: "Old Guys", instagramId: "3", token: "b" }]);
  });

  it("starts off, uses only the page a person picked, and never hands back a secret", async () => {
    await caller.saveMetaApp({ appId: "1234567", secret: "a".repeat(32) });
    rows[0].metaJson.socialConnection.choices = [{ pageId: "2", pageName: "Old Guys", tokenEnc: sealSocialSecret("tok"), instagramId: null, instagramName: null }];
    expect(openSocialSecret(rows[0].metaJson.socialConnection.secretEnc)).toBe("a".repeat(32));
    expect(JSON.stringify(rows)).not.toContain("a".repeat(32));
    await expect(caller.setAutoPost({ on: true })).rejects.toThrow(/Connect Facebook/);
    await caller.pickPage({ pageId: "2" });
    const got = await caller.get();
    expect(got.connection).toMatchObject({ hasSecret: true, autoPost: false, choices: [], connected: { pageName: "Old Guys" } });
    expect(JSON.stringify(got)).not.toMatch(/Enc|social-meta/);
    await caller.setAutoPost({ on: true });
    expect((await caller.get()).connection.autoPost).toBe(true);
    await caller.disconnect();
    expect((await caller.get()).connection).toMatchObject({ connected: null, autoPost: false });
    rows[0].isPublished = true;
    const resources = affiliateResourcesRouter.createCaller({ user: { id: 1, email: "a@b.c", role: "admin" } } as never);
    expect(await resources.adminList()).toEqual([]);
    expect(await resources.published()).toEqual([]);
  });

  it("is admin only", async () => {
    const visitor = socialPostsRouter.createCaller({ user: { id: 2, email: "x@y.z", role: "user" } } as never);
    await expect(visitor.sendNow({ id: 1, platform: "facebook" })).rejects.toThrow();
    await expect(visitor.saveMetaApp({ appId: "1234567", secret: "a".repeat(32) })).rejects.toThrow();
  });
});
