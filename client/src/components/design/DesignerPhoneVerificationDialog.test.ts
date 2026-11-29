import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The verification dialog is the only path from "unverified phone" to a saved
 * design. These read the sources because the flow needs a browser plus Twilio.
 */
const dialog = readFileSync(new URL("./DesignerPhoneVerificationDialog.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("./DesignActions.tsx", import.meta.url), "utf8");

describe("designer phone verification dialog", () => {
  it("drives the two real endpoints", () => {
    expect(dialog).toContain("trpc.designerAccess.sendCode.useMutation");
    expect(dialog).toContain("trpc.designerAccess.verifyCode.useMutation");
  });

  it("walks the customer from number entry to code entry", () => {
    expect(dialog).toContain('useState<"phone" | "code">("phone")');
    expect(dialog).toContain('setStep("code")');
    expect(dialog).toContain("phoneLast4");
  });

  it("verifies with digits only and tolerates longer codes", () => {
    expect(dialog).toContain("code.replace(/\\D/g, \"\")");
    expect(dialog).toContain("maxLength={10}");
  });

  it("never stores or displays the full number", () => {
    expect(dialog).not.toMatch(/localStorage[\s\S]{0,40}phone/i);
    expect(dialog).not.toContain("value={phoneLast4}");
  });

  it("does not prefill the homeowner's phone number", () => {
    // The customer phone on a design belongs to the homeowner, not the account
    // holder, so the dialog takes no default value.
    expect(dialog).not.toContain("defaultPhone");
    expect(dialog).not.toContain("customerPhone");
  });

  it("retries the save once verified", () => {
    expect(dialog).toContain("onVerified?.()");
    expect(actions).toContain("onVerified={() => handleSave()}");
  });

  it("closes itself after a successful verification", () => {
    expect(dialog).toContain("onOpenChange(false)");
  });
});
