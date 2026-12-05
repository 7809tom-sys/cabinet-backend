import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A gate must never cost a sale because OUR side is broken. These assert the
 * fail-open rules by reading the sources; exercising them needs a database and
 * a Twilio outage.
 */
const lib = readFileSync(new URL("../lib/designerAccess.ts", import.meta.url), "utf8");
const design = readFileSync(new URL("./design.ts", import.meta.url), "utf8");
const dialog = readFileSync(new URL("../../client/src/components/design/DesignerPhoneVerificationDialog.tsx", import.meta.url), "utf8");

describe("designer gate fails open on our own faults", () => {
  it("treats a missing table or a missing column as a schema problem, not a customer problem", () => {
    expect(lib).toContain("isDesignerAccessSchemaError");
    expect(lib).toContain("ER_BAD_FIELD_ERROR");
    expect(lib).toContain("unknown column");
    expect(lib).toContain("1054");
  });

  it("keeps consumption permissive when the schema is behind", () => {
    // The catch returns a permissive result instead of throwing.
    const consume = lib.slice(lib.indexOf("export async function consumeDesignerDesign"), lib.indexOf("export async function refundDesignerDesign"));
    expect(consume).toContain("return { unlimited: false, designsRemaining: null, usedFreeDesign: false }");
  });

  it("falls back to the 0297 columns when 0298 has not been applied", () => {
    expect(lib).toContain("loadDesignerAccessWithoutPhoneColumns");
    expect(lib).toContain("phoneE164: null");
    expect(lib).toContain("freeAllowanceStartedAt: null");
  });

  it("lets the save through when verification is not configured", () => {
    expect(design).toContain("!isTwilioVerifyConfigured()");
    expect(design).toContain("allowing this save without counting it");
  });

  it("still refuses a verified-but-spent customer", () => {
    // PAYMENT_REQUIRED must never be softened: that is the paywall, not a fault.
    expect(design).toContain('code: error.code === "phone_unverified" ? "FORBIDDEN" : "PAYMENT_REQUIRED"');
  });

  it("tells the customer they can keep working when sending fails", () => {
    expect(dialog).toContain("Could not send a code");
  });
});
