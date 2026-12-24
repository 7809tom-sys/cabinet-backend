import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const designRouter = readFileSync(resolve(process.cwd(), "server/routers/design.ts"), "utf8");
const captureLead = designRouter.slice(designRouter.indexOf("captureLead: publicProcedure"));
const listLeads = designRouter.slice(designRouter.indexOf("listLeads: protectedProcedure"));

describe("design lead analytics contract", () => {
  it("records visit details on capture and keeps the existing owner subject", () => {
    expect(captureLead).toContain("collectDesignLeadVisit");
    expect(captureLead).toContain("writeDesignLeadAnalytics");
    expect(captureLead).toContain('title: "New design lead"');
    expect(captureLead).toContain("formatDesignLeadOwnerNotice");
    expect(captureLead).toContain("started a design.");
  });

  it("does not notify the platform owner for affiliate launches", () => {
    expect(captureLead).toContain("if (affiliateId == null) try");
    expect(captureLead).toContain("Affiliate launches stay in the");
  });

  it("returns additive nullable visit fields from listLeads", () => {
    expect(listLeads).toContain("withDesignLeadAnalytics");
  });
});
