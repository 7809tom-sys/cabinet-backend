import { beforeEach, describe, expect, it, vi } from "vitest";

const { getDbMock, putMock } = vi.hoisted(() => ({ getDbMock: vi.fn(), putMock: vi.fn(async (key: string) => ({ key, url: `/x/${key}` })) }));
vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./lib/affiliateAccess", () => ({ resolveAffiliateAccess: async () => ({ affiliateId: 1 }) }));
vi.mock("./storage", () => ({ storagePut: putMock, storageGetSignedUrl: vi.fn() }));

const { llmMock } = vi.hoisted(() => ({ llmMock: vi.fn() }));
vi.mock("./_core/llm", () => ({ invokeLLM: llmMock }));

import { MySqlDialect } from "drizzle-orm/mysql-core";
import { socialPostsRouter } from "./routers/socialPosts";
import { affiliateResourcesRouter } from "./routers/affiliateResources";
import { SOCIAL_SETTINGS_CATEGORY, nextSocialSlot, readSocialPostPlan, socialPostState, socialPostText } from "../shared/socialPosts";

let rows: any[];
function fakeDb() {
  const params = (where: any) => new MySqlDialect().sqlToQuery(where).params[0];
  const match = (where: any) => rows.filter((row) => row.id === params(where) || row.category === params(where));
  const result = (list: any[]) => Object.assign(Promise.resolve(list), { orderBy: async () => list, limit: async () => list });
  return {
    select: () => ({ from: () => ({ orderBy: async () => rows, where: (where: any) => result(match(where)) }) }),
    update: () => ({ set: (values: any) => ({ where: async (where: any) => { match(where).forEach((row) => Object.assign(row, structuredClone(values))); } }) }),
    insert: () => ({ values: async (values: any) => { const id = rows.length + 1; rows.push({ id, sortOrder: 0, fileKey: null, body: null, ...values }); return [{ insertId: id }]; } }),
  };
}
const admin = { user: { id: 1, email: "a@b.c", role: "admin" } } as never;
const post = { title: "Measure twice", body: "Bring a tape.", hashtags: ["kitchen"], platforms: ["facebook", "instagram"] as const, scheduledAt: null };
const save = (extra: object = {}) => socialPostsRouter.createCaller(admin).savePost({ ...post, platforms: [...post.platforms], ...extra });

beforeEach(() => { rows = []; getDbMock.mockResolvedValue(fakeDb()); });

describe("social posts", () => {
  it("is admin only", async () => {
    const caller = socialPostsRouter.createCaller({ user: { id: 2, email: "x@y.z", role: "user" } } as never);
    await expect(caller.get()).rejects.toThrow();
    await expect(caller.savePost({ ...post, platforms: [] })).rejects.toThrow();
  });

  it("goes draft, approved, then posted only when a person marks every site", async () => {
    const caller = socialPostsRouter.createCaller(admin);
    const { id } = await save();
    expect(rows[0]).toMatchObject({ type: "social", isPublished: false });
    await expect(caller.markPosted({ id, platform: "facebook", posted: true })).rejects.toThrow(/Approve/);
    expect(socialPostState((await caller.setApproved({ id, approved: true })).plan)).toBe("ready");
    expect(socialPostState((await caller.markPosted({ id, platform: "facebook", posted: true })).plan)).toBe("ready");
    expect(socialPostState((await caller.markPosted({ id, platform: "instagram", posted: true })).plan)).toBe("posted");
    await expect(save({ id })).rejects.toThrow(/already been posted/);
  });

  it("needs a fresh approval after a change, here or on Affiliate Resources", async () => {
    const caller = socialPostsRouter.createCaller(admin);
    const { id } = await save();
    await caller.setApproved({ id, approved: true });
    await save({ id, body: "New words" });
    expect((await caller.get()).posts[0]!.plan.approvedAt).toBeNull();
    await caller.setApproved({ id, approved: true });
    await affiliateResourcesRouter.createCaller(admin).adminSave({ id, type: "social", title: "Changed", meta: { hashtags: [] } });
    expect((await caller.get()).posts[0]!.plan).toMatchObject({ approvedAt: null, platforms: ["facebook", "instagram"] });
  });

  it("will not approve a post with nowhere to go, or store a file that is not a picture or video", async () => {
    const { id } = await save({ platforms: [] });
    await expect(socialPostsRouter.createCaller(admin).setApproved({ id, approved: true })).rejects.toThrow(/at least one/);
    await expect(save({ mimeType: "application/pdf", dataBase64: "AAAA" })).rejects.toThrow(/picture/);
  });

  it("shows social posts already saved under Affiliate Resources as drafts", async () => {
    rows.push({ id: 1, type: "social", title: "Old one", body: "hi", category: "general", metaJson: { hashtags: ["a"] }, isPublished: false });
    expect(socialPostState((await socialPostsRouter.createCaller(admin).get()).posts[0]!.plan)).toBe("draft");
  });

  it("keeps links and pace on one hidden row and refuses a link with a password", async () => {
    const caller = socialPostsRouter.createCaller(admin);
    await caller.saveLinks({ links: [{ platform: "facebook", url: "facebook.com/oldguyscabinetry" }] });
    await caller.saveCadence({ everyDays: 3, time: "08:30" });
    expect(rows).toHaveLength(1);
    expect(rows[0].category).toBe(SOCIAL_SETTINGS_CATEGORY);
    const got = await caller.get();
    expect(got.cadence).toEqual({ everyDays: 3, time: "08:30" });
    expect(got.links.find((link) => link.platform === "facebook")!.url).toContain("facebook.com/oldguyscabinetry");
    await expect(caller.saveLinks({ links: [{ platform: "facebook", url: "https://me:secret@facebook.com/x" }] })).rejects.toThrow();
    const resources = affiliateResourcesRouter.createCaller(admin);
    expect(await resources.adminList()).toEqual([]);
    rows[0].isPublished = true;
    expect(await resources.published()).toEqual([]);
  });

  it("never gives affiliates the posting plan", async () => {
    await save();
    rows[0].isPublished = true;
    expect((await affiliateResourcesRouter.createCaller(admin).published())[0]!.meta).toEqual({ hashtags: ["kitchen"], placeholder: false });
  });

  it("finds the next turn and builds the text to copy", () => {
    const now = new Date(2026, 11, 29, 12, 0);
    const at = (d: Date) => [d.getMonth() + 1, d.getDate(), d.getHours()];
    expect(at(nextSocialSlot([], { everyDays: 2, time: "09:00" }, now))).toEqual([12, 30, 9]);
    const planned = readSocialPostPlan({ scheduledAt: new Date(2026, 11, 31, 9).toISOString() });
    expect(at(nextSocialSlot([planned], { everyDays: 2, time: "09:00" }, now))).toEqual([1, 2, 9]);
    expect(socialPostText("Hi", ["#old guys", "kitchen"])).toBe("Hi\n\n#oldguys #kitchen");
  });

  it("keeps an answer unapproved until a person approves it, and hides it from affiliate resources", async () => {
    const caller = socialPostsRouter.createCaller(admin);
    const base = { question: "What is a filler?", from: "Facebook", forUniversity: true };
    await expect(caller.saveQuestion({ ...base, answer: "", approve: true })).rejects.toThrow(/Write an answer/);
    const { id } = await caller.saveQuestion({ ...base, answer: "A strip.", approve: true });
    expect((await caller.get()).questions[0]).toMatchObject({ question: "What is a filler?", answer: "A strip.", forUniversity: true, approvedAt: expect.any(String) });
    await caller.saveQuestion({ ...base, id, answer: "A thin strip.", approve: false });
    expect((await caller.get()).questions[0]!.approvedAt).toBeNull();
    rows[0].isPublished = true;
    const resources = affiliateResourcesRouter.createCaller(admin);
    expect(await resources.adminList()).toEqual([]);
    expect(await resources.published()).toEqual([]);
  });

  it("hands back an AI suggestion without saving it, and says so when there is none", async () => {
    const caller = socialPostsRouter.createCaller(admin);
    llmMock.mockResolvedValueOnce({ choices: [{ message: { content: " Try this. " } }] });
    expect(await caller.suggestAnswer({ question: "Why?" })).toEqual({ answer: "Try this." });
    expect(rows).toEqual([]);
    llmMock.mockRejectedValueOnce(new Error("no key"));
    await expect(caller.suggestAnswer({ question: "Why?" })).rejects.toThrow(/Type the answer yourself/);
  });

  it("uses a saved picture, and leaves another owner's rows alone", async () => {
    const caller = socialPostsRouter.createCaller(admin);
    rows.push({ id: 1, type: "guide", title: "Stan", category: "general", fileKey: "affiliate-resources/files/stan.png", filename: "stan.png", mimeType: "image/png", metaJson: null, isPublished: false });
    rows.push({ id: 2, type: "social", title: "Theirs", category: "x", metaJson: { socialOwner: "affiliate:7", socialPost: { platforms: ["facebook"] } }, isPublished: false });
    expect((await caller.get()).pictures).toEqual([{ id: 1, title: "Stan" }]);
    await save({ pictureFromId: 1 });
    expect(rows[2].fileKey).toBe("affiliate-resources/files/stan.png");
    expect((await caller.get()).posts.map((entry) => entry.title)).toEqual(["Measure twice"]);
    await expect(caller.setApproved({ id: 2, approved: true })).rejects.toThrow(/not here/);
  });
});
