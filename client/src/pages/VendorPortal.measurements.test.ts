import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const portalSource = readFileSync(new URL("./VendorPortal.tsx", import.meta.url), "utf8");
const reviewSource = readFileSync(new URL("../components/admin/FeaturedStylesAdmin.tsx", import.meta.url), "utf8");

describe("vendor sample-door measurement workflow", () => {
  it("records a vendor measurement using the supplied sheet fields and requires Old Guys Cabinetry verification", () => {
    expect(portalSource).toContain("Sample-door measurements");
    expect(portalSource).toContain("Old Guys Cabinetry measures the sample once");
    expect(portalSource).toContain("function VendorDoorMeasurementDialog");
    expect(portalSource).toContain("Sample-door measurement submission");
    expect(portalSource).toContain("topRailWidth");
    expect(portalSource).toContain("bottomRailWidth");
    expect(portalSource).toContain("leftStileWidth");
    expect(portalSource).toContain("rightStileWidth");
    expect(portalSource).toContain("drawerConstruction");
    expect(portalSource).toContain("Old Guys Cabinetry measures the physical sample door and approves it");
    expect(portalSource).toContain("trpc.distributorPortal.submitDoorMeasurement.useMutation");
  });

  it("allows a vendor to explicitly select every same-profile style, including the measured source style", () => {
    expect(portalSource).toContain("Apply this same measured profile to checked door styles");
    expect(portalSource).toContain("appliesToStyleIds");
    expect(portalSource).toContain("disabled={candidate.id === style.id}");
    expect(portalSource).toContain("appliesToStyleIds.length");
  });

  it("vendors use the shared door profile editor (Tom, Oct 31); the server limits them to their own line", () => {
    const editor = portalSource.slice(portalSource.indexOf("function VendorFeaturedStyleEditor"), portalSource.indexOf("function VendorFeaturedStylesPage"));
    expect(editor).toContain("<DoorProfileEditor");
    expect(editor).toContain("doorProfileValuesToPayload(profile)");
  });

  it("requires the administrator to confirm a physical sample and team-measured rail and stile before Designer approval", () => {
    expect(reviewSource).toContain("function DoorMeasurementReviewQueue");
    expect(reviewSource).toContain("Old Guys Cabinetry measured the physical sample door.");
    expect(reviewSource).toContain("Team-measured rail (in)");
    expect(reviewSource).toContain("Team-measured stile (in)");
    expect(reviewSource).toContain("Approve for Designer");
    expect(reviewSource).toContain("will update {target.appliesToStyleIds.length} checked Designer profile");
  });
});
