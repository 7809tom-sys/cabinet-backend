import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The paywall is only real if the save failure actually leads somewhere. A plain
 * red toast leaves the customer with no button to press, which is the state this
 * change fixes.
 */
const source = readFileSync(new URL("./DesignActions.tsx", import.meta.url), "utf8");

describe("designer paywall trigger", () => {
  it("can navigate to the payment page", () => {
    expect(source).toContain('import { useLocation } from "wouter"');
    expect(source).toContain("const [, navigate] = useLocation();");
  });

  it("recognises the payment-required refusal from design.save", () => {
    expect(source).toContain('code === "PAYMENT_REQUIRED"');
    expect(source).toContain("e.data?.code");
  });

  it("offers the plans page instead of a dead-end error", () => {
    expect(source).toContain('navigate("/plans")');
    expect(source).toContain('id: "designer-paywall"');
    expect(source).toContain('label: "See plans"');
  });

  it("does not navigate away mid-edit and discard unsaved work", () => {
    // The navigate call must live inside the toast action, not run immediately.
    const paywall = source.slice(source.indexOf('code === "PAYMENT_REQUIRED"'), source.indexOf("if (code === \"FORBIDDEN\""));
    expect(paywall).not.toMatch(/^\s*navigate\("\/plans"\);/m);
    expect(paywall).toContain("onClick: () => navigate");
  });

  it("opens the verification dialog for the phone refusal", () => {
    expect(source).toContain('code === "FORBIDDEN"');
    expect(source).toContain("setVerifyOpen(true)");
    expect(source).toContain("<DesignerPhoneVerificationDialog");
  });

  it("keeps the generic error path for everything else", () => {
    expect(source).toContain('toast.error(t("dt_act_save_err"), { description: e.message })');
  });
});
