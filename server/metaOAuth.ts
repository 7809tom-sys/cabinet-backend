/**
 * Facebook sign-in for the Social Media tab.
 * GET /api/meta/connect  admin only: hands back Facebook's own sign-in address
 * GET /api/meta/callback Facebook returns here; pages are saved for the admin to pick from
 */
import type { Express, Request } from "express";
import { parse as parseCookie } from "cookie";
import { eq } from "drizzle-orm";
import { users } from "../drizzle/schema";
import { sdk } from "./_core/sdk";
import { getDb } from "./db";
import { metaLoginUrl, metaPagesFromCode } from "./lib/metaGraph";
import { consumeQboOauthState, issueQboOauthState } from "./lib/qboOauthState";
import { openApp, readConnection, sealPage, writeConnection } from "./lib/socialConnection";

const COOKIE = "meta_oauth_state";
export const META_REDIRECT_URI = process.env.META_REDIRECT_URI ?? "https://www.oldguyscabinetry.com/api/meta/callback";
const back = (result: string) => `/admin?tab=social-media&facebook=${result}`;

async function adminOf(req: Request) {
  try {
    const user = await sdk.authenticateRequest(req);
    return user.role === "admin" ? user : null;
  } catch {
    return null;
  }
}

export function registerMetaRoutes(app: Express) {
  app.get("/api/meta/connect", async (req, res) => {
    const admin = await adminOf(req);
    if (!admin) { res.status(403).json({ error: "Sign in as an admin first." }); return; }
    const db = await getDb();
    const stored = db ? await readConnection(db) : {};
    if (!stored.appId || !stored.secretEnc) { res.status(400).json({ error: "Save the App ID and App secret first." }); return; }
    const state = issueQboOauthState(admin.id);
    res.cookie(COOKIE, state, { httpOnly: true, sameSite: "lax", secure: true, path: "/api/meta", maxAge: 10 * 60 * 1000 });
    res.json({ authorizeUrl: metaLoginUrl(stored.appId, META_REDIRECT_URI, state) });
  });

  app.get("/api/meta/callback", async (req, res) => {
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const pending = consumeQboOauthState(state, parseCookie(req.headers.cookie ?? "")[COOKIE]);
    res.clearCookie(COOKIE, { path: "/api/meta" });
    if (!pending) { res.redirect(302, back("expired")); return; }
    if (typeof req.query.code !== "string") { res.redirect(302, back("cancelled")); return; }
    try {
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");
      const [admin] = await db.select({ role: users.role }).from(users).where(eq(users.id, pending.userId)).limit(1);
      if (admin?.role !== "admin") { res.redirect(302, back("expired")); return; }
      const stored = await readConnection(db);
      const metaApp = openApp(stored);
      if (!metaApp) throw new Error("App details are missing");
      const pages = await metaPagesFromCode(metaApp, req.query.code, META_REDIRECT_URI);
      if (pages.length === 0) { res.redirect(302, back("nopages")); return; }
      // Always ask which page. Tom runs more than one business.
      await writeConnection(db, pending.userId, { ...stored, choices: pages.map(sealPage) });
      res.redirect(302, back("pick"));
    } catch (error) {
      console.error("[social] Facebook sign-in failed", error instanceof Error ? error.message : "unknown error");
      res.redirect(302, back("error"));
    }
  });
}
