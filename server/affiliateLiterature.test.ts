import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const routerSource = readFileSync(resolve(process.cwd(), "server/routers/affiliateLiterature.ts"), "utf8");
const indexSource = readFileSync(resolve(process.cwd(), "server/_core/index.ts"), "utf8");
const componentSource = readFileSync(resolve(process.cwd(), "client/src/components/admin/AffiliateLiteratureAdmin.tsx"), "utf8");
const schemaSource = readFileSync(resolve(process.cwd(), "drizzle/schema.ts"), "utf8");
const navigationSource = readFileSync(resolve(process.cwd(), "client/src/components/admin/AdminGroupedTabs.tsx"), "utf8");

describe("affiliate literature library contracts", () => {
  it("stores documents in a dedicated table with draft/published metadata", () => {
    expect(schemaSource).toContain('mysqlTable("affiliate_literature"');
    expect(schemaSource).toContain("isPublished: boolean(\"isPublished\")");
    expect(schemaSource).toContain("category: varchar(\"category\"");
    expect(schemaSource).toContain("fileKey: varchar(\"fileKey\"");
  });

  it("keeps all document mutations admin-only and uses object storage", () => {
    expect(routerSource).toContain("adminProcedure");
    expect(routerSource).toContain("storagePut(fileKey, buffer, mimeType)");
    expect(routerSource).toContain("MAX_FILE_BYTES = 24 * 1024 * 1024");
    expect(routerSource).toContain('application/pdf');
    expect(routerSource).toContain('video/mp4');
    expect(routerSource).toContain('"image/png"');
    expect(routerSource).toContain('"image/jpeg"');
    expect(routerSource).toContain('"image/webp"');
    expect(routerSource).toContain("adminUpload");
    expect(routerSource).toContain("adminUpdate");
    expect(routerSource).toContain("adminDelete");
    expect(routerSource).toContain("LIBRARY_CATEGORIES");
    expect(routerSource).toContain("z.enum(LIBRARY_CATEGORIES)");
  });

  it("enumerates Video Ads with the other library categories", () => {
    const visibilitySource = readFileSync(resolve(process.cwd(), "shared/libraryVisibility.ts"), "utf8");
    expect(visibilitySource).toContain('"Video Ads"');
    expect(visibilitySource).toContain('"Sales & Marketing"');
    expect(visibilitySource).toContain('"Product Catalogs"');
    expect(componentSource).toContain("LIBRARY_CATEGORIES");
  });

  it("keeps every document internal until the Affiliate library checkbox is ticked", () => {
    expect(schemaSource).toContain('visibility: varchar("visibility", { length: 16 }).default("internal").notNull()');
    expect(routerSource).toContain("inAffiliateLibrary: z.boolean().default(false)");
    expect(routerSource).toContain("visibilityForAffiliateLibrarySwitch(input.inAffiliateLibrary)");
  });

  it("exposes the operational controls admins need", () => {
    expect(componentSource).toContain("Literature Library");
    expect(componentSource).toContain("AFFILIATE_LIBRARY_SWITCH_LABEL");
    expect(componentSource).toContain("Library contents");
    expect(componentSource).toContain("accept={LITERATURE_FILE_ACCEPT}");
    expect(componentSource).toContain(".pdf,.docx,.xlsx,.pptx,.txt,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp");
    expect(navigationSource).toContain('value: "affiliate-literature"');
    expect(navigationSource).toContain('<AffiliateLiteratureAdmin />');
  });

  it("accepts a 24 MB file once it has been base64-encoded to about 32 MB", () => {
    const limitMb = Number(/express\.json\(\{\s*limit:\s*"(\d+)mb"\s*\}\)/.exec(indexSource)?.[1]);
    const base64Bytes = Math.ceil((24 * 1024 * 1024) / 3) * 4;
    // The JSON envelope sits on top of the encoded file. 40mb is the floor.
    expect(limitMb * 1024 * 1024).toBeGreaterThan(base64Bytes + 1024 * 1024);
    expect(indexSource).toContain('express.urlencoded({ limit: "50mb"');
  });
});
