import { describe, expect, it, vi } from "vitest";
import { ROOM_SCENE_3D_FLOOR_ARTIFACT_RULE, ROOM_SCENE_3D_REFERENCE_RULE, ROOM_SCENE_CABINETRY_RULE } from "../lib/roomScenePromptRules";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const { signedMock } = vi.hoisted(() => ({
  signedMock: vi.fn(async (key: string) => `https://signed.example/${key}`),
}));

vi.mock("../storage", () => ({
  storageGetSignedUrl: signedMock,
  storagePut: vi.fn(),
}));

import { canonicalizeDeterministicRenderProvenance, exactPlanPrompt, geminiMaterialReferences, isAllowedMaterialReferenceUrl, isDlWixDoorSampleUrl, manualAiPrompt, normalizePhotoQualityMaterialUrl, photoQualityLeadSchema, photoRenderProvenanceSchema, photoRenderProvenanceSummary, readJpegDimensions, signedReferenceUrl } from "./designPhotoRenders";

describe("design photo render safeguards", () => {
  it("treats the captured Designer scene as a locked plan and camera reference", () => {
    const prompt = exactPlanPrompt("12 exact placed items. Countertop: Calacatta Oro.");
    expect(prompt).toContain("exact locked Old Guys Cabinetry Designer plan and camera composition");
    expect(prompt).toContain("not a screenshot, wireframe, illustration, or a copy of the reference pixels");
    expect(prompt).toContain("do not add, remove, move, rotate, resize, substitute, merge, hide, or invent");
    expect(prompt).toContain("Do not change the camera angle, crop, viewpoint, or room dimensions");
    expect(prompt).toContain("Use the following reference images only to improve physically plausible surface appearance");
    expect(prompt.startsWith(ROOM_SCENE_CABINETRY_RULE)).toBe(true);
    expect(prompt).toContain(ROOM_SCENE_3D_REFERENCE_RULE);
    expect(prompt).toContain("Preserve the reference's cabinetry pixel-faithfully, in the same positions.");
    expect(prompt).toContain(ROOM_SCENE_3D_FLOOR_ARTIFACT_RULE);
    expect(prompt).toContain("no raised platform, white ledge, trim strip, or border around the floor's edge");
    expect(prompt).toContain("After rendering, check the island cabinet color against the locked 3D reference");
    expect(prompt.indexOf(ROOM_SCENE_CABINETRY_RULE)).toBeLessThan(prompt.indexOf("12 exact placed items. Countertop: Calacatta Oro."));
    expect(prompt).toContain("12 exact placed items. Countertop: Calacatta Oro.");
  });

  it("tells the manual AI handoff prompt to drop the Designer floor-platform edge and keep the locked plan", () => {
    const provenance = photoRenderProvenanceSchema.parse({
      contractVersion: "exact-plan-v1",
      designId: 42,
      designRevision: "2026-09-02T08:30:00.000Z",
      planFingerprint: "c".repeat(64),
      geometryLock: "locked-current-plan-with-placed-cabinets-and-openings",
      camera: { position: [1, 2, 3], target: [4, 5, 6], zoom: 1.25 },
      materials: [
        { role: "cabinet", productId: 12, name: "Rustic Hickory", materialImageUrl: "https://www.cabinetdealz.com/materials/hickory.webp" },
        { role: "countertop", productId: 21, name: "Calacatta Oro", materialImageUrl: "https://www.cabinetdealz.com/materials/oro.webp" },
        { role: "flooring", productId: 34, name: "Aveline 20mil", materialImageUrl: "https://buildpelican.com/materials/aveline.webp" },
        { role: "backsplash", productId: 55, name: "White tile", materialImageUrl: null },
        { role: "faucet", productId: 71, name: "Pull-down Faucet", materialImageUrl: null },
        { role: "sink", productId: 72, name: "Single Bowl Sink", materialImageUrl: null },
      ],
      materialManifest: [{ id: "cabinet:12", role: "cabinet door/finish", label: "Rustic Hickory", itemIds: ["cabinet:12"], referenceUrl: "https://www.cabinetdealz.com/materials/hickory.webp", provenance: "cabinet door/finish: Rustic Hickory" }],
      missingMaterialInputs: [],
      sourceImageHash: "a".repeat(64),
      generationMethod: "manual-final-review-image-service",
    });
    const prompt = manualAiPrompt(provenance, []);
    expect(prompt).toContain("Do not alter its layout, cabinets, fillers, countertop runs, appliances, fixtures, walls, doors, windows, island, dimensions, or viewpoint.");
    expect(prompt).toContain(ROOM_SCENE_3D_FLOOR_ARTIFACT_RULE);
    expect(prompt).toContain("Keep normal baseboards where the floor meets the walls");
    expect(prompt).toContain("Cabinets, appliances, walls, windows, and the camera stay unchanged.");
    expect(prompt).toContain("After rendering, check the island cabinet color against the locked 3D reference");
    expect(prompt).toContain("If it does not match, re-render once.");
  });

  it("requires immutable exact-plan provenance with real product identities and a source-image hash", () => {
    const provenance = photoRenderProvenanceSchema.parse({
      contractVersion: "exact-plan-v1",
      designId: 42,
      designRevision: "2026-09-02T08:30:00.000Z",
      planFingerprint: "c".repeat(64),
      geometryLock: "locked-current-plan-with-placed-cabinets-and-openings",
      camera: { position: [1, 2, 3], target: [4, 5, 6], zoom: 1.25 },
      materials: [
        { role: "cabinet", productId: 12, name: "Rustic Hickory", materialImageUrl: "https://www.cabinetdealz.com/materials/hickory.webp" },
        { role: "countertop", productId: 21, name: "Calacatta Oro", materialImageUrl: "https://www.cabinetdealz.com/materials/oro.webp" },
        { role: "flooring", productId: 34, name: "Aveline 20mil", materialImageUrl: "https://buildpelican.com/materials/aveline.webp" },
        { role: "backsplash", productId: 55, name: "White tile", materialImageUrl: null },
        { role: "faucet", productId: 71, name: "Pull-down Faucet", materialImageUrl: null },
        { role: "sink", productId: 72, name: "Single Bowl Sink", materialImageUrl: null },
      ],
      materialManifest: [{ id: "cabinet:12", role: "cabinet door/finish", label: "Rustic Hickory", itemIds: ["cabinet:12"], referenceUrl: "https://www.cabinetdealz.com/materials/hickory.webp", provenance: "cabinet door/finish: Rustic Hickory" }],
      missingMaterialInputs: [],
      sourceImageHash: "a".repeat(64),
      generationMethod: "manual-final-review-image-service",
    });

    expect(photoRenderProvenanceSummary(provenance)).toContain("Saved design #42 revision 2026-09-02T08:30:00.000Z");
    expect(photoRenderProvenanceSummary(provenance)).toContain("Flooring: Aveline 20mil");
    expect(photoRenderProvenanceSchema.parse({ ...provenance, designId: 0 }).designId).toBe(0);
    expect(() => photoRenderProvenanceSchema.parse({ ...provenance, designId: -1 })).toThrow();
    expect(() => photoRenderProvenanceSchema.parse({ ...provenance, sourceImageHash: "not-a-hash" })).toThrow();
    expect(() => photoRenderProvenanceSchema.parse({ ...provenance, materials: provenance.materials.slice(0, 3) })).toThrow();
  });

  it("upgrades approved Old Guys Cabinetry material-storage paths before validation and still rejects untrusted hosts", () => {
    expect(normalizePhotoQualityMaterialUrl("/manus-storage/desert_clay_11_81_interlocking_mosaic_0aa381c4.webp"))
      .toBe("https://www.cabinetdealz.com/manus-storage/desert_clay_11_81_interlocking_mosaic_0aa381c4.webp");
    expect(normalizePhotoQualityMaterialUrl("https://3000-preview.manus.space/manus-storage/astoria.webp"))
      .toBe("https://www.cabinetdealz.com/manus-storage/astoria.webp");
    expect(normalizePhotoQualityMaterialUrl("https://3000-preview.manus.space/not-material/astoria.webp"))
      .toBe("https://3000-preview.manus.space/not-material/astoria.webp");
    const provenance = photoRenderProvenanceSchema.parse({
      contractVersion: "exact-plan-v1",
      designId: 42,
      designRevision: null,
      planFingerprint: "d".repeat(64),
      geometryLock: "locked-current-plan-with-placed-cabinets-and-openings",
      camera: { position: [1, 2, 3], target: [4, 5, 6], zoom: 1.25 },
      materials: [
        { role: "cabinet", productId: 12, name: "Rustic Hickory", materialImageUrl: "/manus-storage/rustic_hickory_vertical_grain_32d9e28a.webp" },
        { role: "countertop", productId: 21, name: "Bedrock 3cm", materialImageUrl: "/manus-storage/pelican/quartz/bedrock-3cm_source_slab_e61a47e8.webp" },
        { role: "flooring", productId: 54, name: "Astoria 22mil Vinyl Flooring", materialImageUrl: "/manus-storage/astoria_22mil_9x60_staggered_floor_cd0a1cf7.webp" },
        { role: "backsplash", productId: 183, name: "Desert Clay", materialImageUrl: "/manus-storage/desert_clay_11_81_interlocking_mosaic_0aa381c4.webp" },
        { role: "faucet", productId: 71, name: "Pull-down Faucet", materialImageUrl: null },
        { role: "sink", productId: 72, name: "Single Bowl Sink", materialImageUrl: null },
      ],
      materialManifest: [{ id: "cabinet:12", role: "cabinet door/finish", label: "Rustic Hickory", itemIds: ["cabinet:12"], referenceUrl: "/manus-storage/rustic_hickory_vertical_grain_32d9e28a.webp", provenance: "cabinet door/finish: Rustic Hickory" }],
      missingMaterialInputs: [],
      sourceImageHash: "b".repeat(64),
      generationMethod: "manual-final-review-image-service",
    });
    expect(provenance.materials[3]?.materialImageUrl)
      .toBe("https://www.cabinetdealz.com/manus-storage/desert_clay_11_81_interlocking_mosaic_0aa381c4.webp");
    expect(() => photoRenderProvenanceSchema.parse({
      ...provenance,
      materials: provenance.materials.map((material, index) => index === 2
        ? { ...material, materialImageUrl: "https://untrusted.example/floor.webp" }
        : material),
    })).toThrow("Material references must be Old Guys Cabinetry or manufacturer image URLs.");
  });

  it("never looks up a cabinet door-style ID in the Pelican products table when the cabinet has no swatch", async () => {
    const lookedUp: unknown[] = [];
    const fakeDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: async () => {
              lookedUp.push(table);
              return [];
            },
          }),
        }),
      }),
    } as unknown as Parameters<typeof geminiMaterialReferences>[0];
    const provenance = photoRenderProvenanceSchema.parse({
      contractVersion: "exact-plan-v1",
      designId: 42,
      designRevision: null,
      planFingerprint: "e".repeat(64),
      geometryLock: "locked-current-plan-with-placed-cabinets-and-openings",
      camera: { position: [1, 2, 3], target: [4, 5, 6], zoom: 1.25 },
      materials: [
        // Door-style ID 12 with no fetchable swatch (a browser-only stain texture).
        { role: "cabinet", productId: 12, name: "Oxford Toffee", materialImageUrl: null },
        // A Pelican countertop with no swatch still falls back to its product row.
        { role: "countertop", productId: 21, name: "Bedrock 3cm", materialImageUrl: null },
        { role: "flooring", productId: null, name: null, materialImageUrl: null },
        { role: "backsplash", productId: null, name: null, materialImageUrl: null },
        { role: "faucet", productId: null, name: null, materialImageUrl: null },
        { role: "sink", productId: null, name: null, materialImageUrl: null },
      ],
      materialManifest: [{ id: "cabinet:0", role: "cabinet door/finish", label: "B24 — Base", itemIds: ["cab-1"], referenceUrl: null, referenceSource: "locked-designer-jpeg", provenance: "cabinet door/finish: B24 — Base" }],
      missingMaterialInputs: [],
      sourceImageHash: "f".repeat(64),
      generationMethod: "manual-final-review-gemini-nano-banana-v1",
    });

    const references = await geminiMaterialReferences(fakeDb, provenance);

    expect(references).toEqual([]);
    // Exactly one lookup: the countertop's Pelican product. None for the cabinet.
    expect(lookedUp).toHaveLength(1);
  });

  it("requires a consented, contactable customer lead shape for customer Photo Quality requests", () => {
    expect(photoQualityLeadSchema.parse({
      name: "Sample Customer",
      email: "customer@example.com",
      phone: "+1 (555) 555-0199",
      followUpConsent: true,
    })).toMatchObject({ phone: "+1 (555) 555-0199", followUpConsent: true });
    expect(() => photoQualityLeadSchema.parse({
      name: "Sample Customer",
      email: "customer@example.com",
      phone: "555-555-0199",
      followUpConsent: false,
    })).toThrow();
  });

  it("creates the CRM follow-up event only after the customer phone is verified", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain('request.verificationStatus === "verified"');
    expect(source).toContain('emitPhotoQualityLead({');
    expect(source).toContain('phoneVerification: "verified_twilio"');
  });

  it("persists a deterministic high-resolution exact-scene render rather than submitting the locked screenshot to an image interpreter", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("manual-final-review-deterministic-webgl-v1");
    expect(source).toContain("storagePut(");
    expect(source).toContain("deterministic-webgl-high-resolution-v1");
    expect(source).not.toContain("generateImage(");
  });

  it("keeps Google image tests locked to administrators or the matching affiliate's saved storefront plan, outside the customer CRM flow", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("startGeminiImageTest: protectedProcedure");
    expect(source).toContain("pollGeminiImageTest: protectedProcedure");
    expect(source).toContain("getGeminiImageTestJob: protectedProcedure");
    expect(source).toContain("designId: z.number().int().nonnegative()");
    expect(source).toContain("const administratorSnapshot = input.designId === 0");
    expect(source).toContain("imageUrl: job.imageUrl");
    expect(source).toContain("async function requireGeminiImageTestAccess(");
    expect(source).toContain("access.affiliateId !== design.affiliateId");
    expect(source).toContain("access?.accessDesigner");
    expect(source).toContain("Google image generation is available only for saved plans in your affiliate storefront.");
    expect(source).toContain("const administratorSnapshot = input.provenance.designId === 0");
    expect(source).toContain("validatePhotoProvenanceAgainstSavedDesign(input.provenance, design!)");
    expect(source).toContain("generateGeminiExactPlanTest({");
    expect(source).toContain("pollGeminiExactPlanTest(job.interactionId)");
    expect(source).toContain("designGeminiImageTestJobs");
    expect(source).toContain("admin-google-image-tests/");
    expect(source).toContain('generationMethod: "manual-final-review-gemini-nano-banana-v1"');
    expect(source).toContain("queueGeminiImageTestJob(job.id)");
    expect(source).toContain("admin-google-image-test-sources/");
    expect(source).toContain('status: "queued"');
    expect(source).toContain("sourceImageKey: storedSource.key");
    expect(source).toContain("GEMINI_IMAGE_TEST_RETRY_DELAYS_MS");
    expect(source).toContain("isRetryableGeminiImageTestFailure");
    expect(source).toContain("Retrying automatically in");
    expect(source).toContain("nextRetryAt: job.nextRetryAt");
    expect(source).toContain("affiliateGeneratedImages");
    expect(source).toContain('sourceType: "gemini"');
    expect(source).toContain("sourceId: job.id");
    expect(source).toContain("onDuplicateKeyUpdate({ set: { originalUrl: stored.url");
    expect(source).toContain("affiliateStyleBranding");
    expect(source).toContain("roomSceneUrl: stored.url");
    expect(source).toContain("featured: true");
  });

  it("recovers queued retries and pending Google interactions without a browser or restart-sensitive timer", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    const serverSource = readFileSync(new URL("../_core/index.ts", import.meta.url), "utf8");

    expect(source).toContain("export async function recoverDueGeminiImageTestJobs()");
    expect(source).toContain('eq(designGeminiImageTestJobs.status, "queued")');
    expect(source).toContain('eq(designGeminiImageTestJobs.status, "pending")');
    expect(source).toContain("await runQueuedGeminiImageTestJob(job.id)");
    expect(source).toContain("await pollPendingGeminiImageTestJob(db, job)");
    expect(source).not.toContain("setTimeout(() => queueGeminiImageTestJob");
    // Recovery runs from a durable in-server schedule (no platform callback or cron cookie).
    expect(serverSource).toContain('cron.schedule(');
    expect(serverSource).toContain('"* * * * *"');
    expect(serverSource).toContain('timezone: "America/Chicago"');
    expect(serverSource).toContain("await recoverDueGeminiImageTestJobs()");
    expect(serverSource).not.toContain("/api/scheduled/");
    expect(serverSource).not.toContain("authenticateCronRequest");
  });

  it("persists the administrator Google image test by saved-plan ID and reopens only the current locked plan revision", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("getSavedGeminiImageTest: protectedProcedure");
    expect(source).toContain("eq(designPhotoRenders.kitchenDesignId, design.id)");
    expect(source).toContain('eq(designPhotoRenders.generationMethod, "manual-final-review-gemini-nano-banana-v1")');
    expect(source).toContain("provenance.designRevision !== savedPhotoPlanRevision(design)");
    expect(source).toContain("provenance.planFingerprint !== savedPhotoPlanFingerprint(design)");
    expect(source).toContain("kitchenDesignId: design.id");
    expect(source).toContain("onDuplicateKeyUpdate({");
  });

  it("expires an abandoned pending Google job so the same saved plan can start a new test", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("const GEMINI_IMAGE_TEST_STALE_MS = 5 * 60 * 1000");
    expect(source).toContain("The earlier Google image test expired before it completed. You can start a new test.");
    expect(source).toContain("startedAt: job.startedAt");
    expect(source).toContain("restartPending: z.boolean().optional()");
    expect(source).toContain("The earlier Google image test was replaced by a fresh administrator test.");
    expect(source).toContain('const administratorSnapshot = input.provenance.designId === 0');
    expect(source).toContain('revision = "administrator-current-snapshot"');
    expect(source).toContain('kitchenDesignId: design?.id ?? 0');
    expect(source).toContain('kitchenDesignId: design?.id ?? null');
  });

  it("never reopens, polls, or queues an earlier image job with a stale material-manifest wire format", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("hasCurrentGeminiMaterialManifestWireVersion");
    expect(source.match(/hasCurrentGeminiMaterialManifestWireVersion\(/g)?.length).toBeGreaterThanOrEqual(4);
    expect(source).toContain("This earlier Google image test used an outdated material package. Reopen Final preview and start a fresh test.");
  });

  it("reads actual deterministic JPEG dimensions instead of trusting a client resolution claim", () => {
    // Minimal JPEG with a baseline SOF0 segment declaring a 2560 × 1440 capture.
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x05, 0xa0, 0x0a, 0x00, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
    expect(readJpegDimensions(bytes)).toEqual({ width: 2560, height: 1440 });
    expect(() => readJpegDimensions(Buffer.from("not-a-jpeg"))).toThrow("must be a JPEG");
  });

  it("stores a canonical server hash for the exact decoded deterministic JPEG when mobile client metadata drifts", () => {
    const provenance = photoRenderProvenanceSchema.parse({
      contractVersion: "exact-plan-v1",
      designId: 0,
      designRevision: null,
      planFingerprint: "e".repeat(64),
      geometryLock: "locked-current-plan-with-placed-cabinets-and-openings",
      camera: { position: [1, 2, 3], target: [4, 5, 6], zoom: 1.25 },
      materials: [
        { role: "cabinet", productId: 12, name: "Rustic Hickory", materialImageUrl: null },
        { role: "countertop", productId: 21, name: "Calacatta Oro", materialImageUrl: null },
        { role: "flooring", productId: 34, name: "Astoria", materialImageUrl: null },
        { role: "backsplash", productId: 55, name: "Desert Clay", materialImageUrl: null },
        { role: "faucet", productId: 71, name: "Pull-down Faucet", materialImageUrl: null },
        { role: "sink", productId: 72, name: "Single Bowl Sink", materialImageUrl: null },
      ],
      materialManifest: [{ id: "cabinet:12", role: "cabinet door/finish", label: "Rustic Hickory", itemIds: ["cabinet:12"], referenceUrl: null, referenceSource: "locked-designer-jpeg", provenance: "cabinet door/finish: Rustic Hickory" }],
      missingMaterialInputs: [],
      sourceImageHash: "f".repeat(64),
      generationMethod: "manual-final-review-deterministic-webgl-v1",
    });
    const exactJpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x05, 0xa0, 0x0a, 0x00, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);

    const canonical = canonicalizeDeterministicRenderProvenance(provenance, exactJpegBytes);

    expect(canonical.sourceImageHash).toBe(createHash("sha256").update(exactJpegBytes).digest("hex"));
    expect(canonical.sourceImageHash).not.toBe(provenance.sourceImageHash);
    expect(canonical.geometryLock).toBe(provenance.geometryLock);
    expect(canonical.camera).toEqual(provenance.camera);
    expect(canonical.materials).toEqual(provenance.materials);
  });

  it("does not reject an exact JPEG solely because a client-reported hash differs", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("canonicalizeDeterministicRenderProvenance(input.provenance, renderedBytes)");
    expect(source).toContain("storing the canonical byte hash");
    expect(source).not.toContain("The locked deterministic render did not match its recorded source hash");
  });

  it("notifies only a verified customer after their exact saved-plan image is completed", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("async function sendCustomerImageReadyEmail");
    expect(source).toContain('request.generationStatus !== "completed" || !request.imageUrl');
    expect(source).toContain("request.imageReadyEmailSentAt");
    expect(source).toContain("https://www.oldguyscabinetry.com/design?load=${request.kitchenDesignId}&preview=3d");
    expect(source).toContain("getLatestCustomerReadyImage: protectedProcedure");
    expect(source).toContain('eq(designImageRequests.kitchenDesignId, input.designId)');
    expect(source).toContain('eq(designImageRequests.verificationStatus, "verified")');
    expect(source).toContain('eq(designImageRequests.generationStatus, "completed")');
    expect(source).toContain("sendCrmDealEmail");
    expect(source).toContain("sendCrmCustomerEmail");
    expect(source).toContain("imageReadyEmailSentAt: new Date()");
  });

  it("prepares a verified customer-only manual AI handoff with the locked plan and every selected Pelican reference", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("prepareManualAiHandoff: protectedProcedure");
    expect(source).toContain('ctx.user.role === "admin"');
    expect(source).toContain("validatePhotoProvenanceAgainstSavedDesign(input.provenance, design)");
    expect(source).toContain('request.verificationStatus !== "verified"');
    expect(source).toContain("selectedPelicanIds(design.selectedSurfaces)");
    expect(source).toContain("manualAiReferences(db, design, canonicalProvenance)");
    expect(source).toContain("composeManualHandoffBoard(sourceBytes, references)");
    expect(source).toContain("manual-ai-handoffs/");
    expect(source).toContain("selectedPelicanReferences");
    expect(source).toContain("manualHandoffBoardUrl: storedBoard.url");
    expect(source).not.toContain("const cards = references.slice(0, 6)");
  });

  it("creates one high-priority CRM Image Review item linked to the verified request and exact saved plan", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("async function ensureManualAiReviewCrmDeal");
    expect(source).toContain('stage: "image_review"');
    expect(source).toContain('source: "verified_plan_image_request"');
    expect(source).toContain("crmDealId: dealId");
    expect(source).toContain("crmDealDesigns");
    expect(source).toContain("Verified kitchen image request received.");
    expect(source).toContain("const crmDealId = await ensureManualAiReviewCrmDeal(db, request, design)");
    expect(source).toContain("crmReviewUrl: `https://www.oldguyscabinetry.com/admin?tab=crm&deal=${crmDealId}`");
    expect(source).toContain("Finished manual AI kitchen image attached to the unchanged saved plan.");
  });

  it("accepts a staff-returned manual result only for the unchanged verified plan and then reuses customer-ready delivery", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("attachManualAiResult: protectedProcedure");
    expect(source).toContain("verifiedManualImageUrl(input.imageUrl)");
    expect(source).toContain("request.manualHandoffPreparedAt");
    expect(source).toContain("savedPhotoPlanRevision(design) !== request.designRevision");
    expect(source).toContain("savedPhotoPlanFingerprint(design) !== request.planFingerprint");
    expect(source).toContain('generationMethod: "manual-final-review-human-ai-v1"');
    expect(source).toContain("manualResultAttachedAt: completedAt");
    expect(source).toContain("sendCustomerImageReadyEmail(db, completedRequest)");
  });

  it("makes manual handoff email delivery configuration explicit instead of silently claiming a package email was sent", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("emailDeliveryConfigured");
    expect(source).toContain("internalManualHandoffRecipients(notifications.onNewDesignLead).length > 0");
    expect(source).toContain("manualHandoffEmailSentAt");
    expect(source).toContain("if (recipients.length > 0 && !request.manualHandoffEmailSentAt)");
  });
});

describe("DL Cabinetry Wix door samples", () => {
  const DL_WHITE_SHAKER = "https://static.wixstatic.com/media/036bd4_90049ee3006a4f14a297b76cfe211385~mv2.png";
  const SITE = "https://www.cabinetdealz.com";
  const materialUrlSchema = photoRenderProvenanceSchema.shape.materials.element.shape.materialImageUrl;

  it("accepts only the DL account folder on the Wix media host over https", () => {
    expect(isDlWixDoorSampleUrl(DL_WHITE_SHAKER)).toBe(true);
    expect(isDlWixDoorSampleUrl("https://STATIC.WIXSTATIC.COM/media/036bd4_cc5c724139c24be6b5d338d00fea97d1~mv2.jpg")).toBe(true);
    // Another Wix account folder.
    expect(isDlWixDoorSampleUrl("https://static.wixstatic.com/media/a1b2c3_90049ee3006a4f14a297b76cfe211385~mv2.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("https://static.wixstatic.com/media/036bd4/other.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("https://static.wixstatic.com/media/036bd4_/../a1b2c3_x.png")).toBe(false);
    // Non-https links.
    expect(isDlWixDoorSampleUrl("http://static.wixstatic.com/media/036bd4_90049ee3006a4f14a297b76cfe211385~mv2.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("ftp://static.wixstatic.com/media/036bd4_x.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isDlWixDoorSampleUrl("blob:https://static.wixstatic.com/media/036bd4_x")).toBe(false);
    // Lookalike hosts, ports and credentials.
    expect(isDlWixDoorSampleUrl("https://static.wixstatic.com.evil.example/media/036bd4_x.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("https://evilstatic.wixstatic.com/media/036bd4_x.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("https://static-wixstatic.com/media/036bd4_x.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("https://static.wixstatic.com@evil.example/media/036bd4_x.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("https://user@static.wixstatic.com/media/036bd4_x.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("https://static.wixstatic.com:8443/media/036bd4_x.png")).toBe(false);
    expect(isDlWixDoorSampleUrl("not a url")).toBe(false);
  });

  it("lets the material allowlist accept the DL folder and still reject other Wix folders and lookalikes", () => {
    expect(materialUrlSchema.parse(DL_WHITE_SHAKER)).toBe(DL_WHITE_SHAKER);
    for (const rejected of [
      "https://static.wixstatic.com/media/a1b2c3_90049ee3006a4f14a297b76cfe211385~mv2.png",
      "http://static.wixstatic.com/media/036bd4_90049ee3006a4f14a297b76cfe211385~mv2.png",
      "https://static.wixstatic.com.evil.example/media/036bd4_x.png",
    ]) {
      expect(() => materialUrlSchema.parse(rejected)).toThrow("Material references must be Old Guys Cabinetry or manufacturer image URLs.");
    }
  });

  it("hands the DL door sample URL to Gemini and still drops other Wix folders", async () => {
    await expect(signedReferenceUrl(DL_WHITE_SHAKER)).resolves.toBe(DL_WHITE_SHAKER);
    await expect(signedReferenceUrl("https://static.wixstatic.com/media/a1b2c3_x~mv2.png")).resolves.toBeNull();
    await expect(signedReferenceUrl("http://static.wixstatic.com/media/036bd4_x~mv2.png")).resolves.toBeNull();
    await expect(signedReferenceUrl("https://static.wixstatic.com.evil.example/media/036bd4_x.png")).resolves.toBeNull();
  });

  it("accepts the reproduced DL White Shaker locked-plan payload that failed in production on Dec 8, 2026", () => {
    const manifestEntry = (id: string, role: string, url: string | null) => ({
      id, role, label: id, itemIds: [id], referenceUrl: url,
      referenceSource: url ? "catalog-image" : "locked-designer-jpeg", provenance: "x",
    });
    const payload = {
      contractVersion: "exact-plan-v1",
      designId: 42,
      designRevision: null,
      planFingerprint: "a".repeat(64),
      geometryLock: "locked-current-plan-with-placed-cabinets-and-openings",
      camera: { position: [1, 2, 3], target: [4, 5, 6], zoom: 1 },
      materials: [
        { role: "cabinet", productId: 600001, name: "White Shaker", materialImageUrl: DL_WHITE_SHAKER },
        { role: "countertop", productId: 21, name: "Quartz", materialImageUrl: `${SITE}/manus-storage/pelican/quartz/q.webp` },
        { role: "flooring", productId: 34, name: "Flooring", materialImageUrl: `${SITE}/manus-storage/pelican/f.webp` },
        { role: "backsplash", productId: 55, name: "Backsplash", materialImageUrl: `${SITE}/manus-storage/pelican/b.webp` },
        { role: "faucet", productId: null, name: null, materialImageUrl: null },
        { role: "sink", productId: null, name: null, materialImageUrl: null },
      ],
      renderSpecification: {
        perimeterCabinets: { name: "White Shaker", color: "White Shaker", doorStyle: "Shaker", productId: 600001, materialImageUrl: DL_WHITE_SHAKER },
        islandCabinets: null, perimeterCountertop: null, islandCountertop: null, hardware: "none", appliances: [], glassStackers: [],
      },
      materialManifest: [
        ...Array.from({ length: 9 }, (_, index) => manifestEntry(`cabinet:${index}`, "cabinet door/finish", DL_WHITE_SHAKER)),
        manifestEntry("surface:countertop", "countertop", `${SITE}/manus-storage/pelican/quartz/q.webp`),
        manifestEntry("surface:flooring", "flooring", `${SITE}/manus-storage/pelican/f.webp`),
        manifestEntry("surface:backsplash", "backsplash", `${SITE}/manus-storage/pelican/b.webp`),
      ],
      missingMaterialInputs: [],
      sourceImageHash: "b".repeat(64),
      generationMethod: "manual-final-review-gemini-nano-banana-v1",
    };
    const result = photoRenderProvenanceSchema.safeParse(payload);
    expect(result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)).toEqual([]);
    expect(result.success && result.data.materials[0]?.materialImageUrl).toBe(DL_WHITE_SHAKER);
    expect(result.success && result.data.materialManifest[0]?.referenceUrl).toBe(DL_WHITE_SHAKER);

    const otherWix = DL_WHITE_SHAKER.replace("036bd4_", "a1b2c3_");
    const rejected = photoRenderProvenanceSchema.safeParse({
      ...payload,
      materials: payload.materials.map((material, index) => index === 0 ? { ...material, materialImageUrl: otherWix } : material),
    });
    expect(rejected.success).toBe(false);
  });
});

describe("material reference allowlist", () => {
  const materialUrlSchema = photoRenderProvenanceSchema.shape.materials.element.shape.materialImageUrl;
  const MESSAGE = "Material references must be Old Guys Cabinetry or manufacturer image URLs.";
  const accepted = [
    "https://oldguyscabinetry.com/manus-storage/doors/white.webp",
    "https://www.oldguyscabinetry.com/manus-storage/doors/white.webp",
    "https://WWW.OLDGUYSCABINETRY.COM/textures/dlc-fr26/grain/chestnut.png",
    "https://preview.oldguyscabinetry.com/textures/oak.webp",
    "https://cabinetdealz.com/materials/oak.webp",
    "https://www.cabinetdealz.com/manus-storage/pelican/quartz/q.webp",
    "https://shop.cabinetdealz.com/manus-storage/pelican/f.webp",
    "https://cabinet-frontend-cinch-ai-builder.vercel.app/manus-storage/doors/white.webp",
    "https://cabinet-frontend-git-main-cinch-ai-builder.vercel.app/textures/oak.png",
    "https://cabinet-frontend-abc123-cinch-ai-builder.vercel.app/manus-storage/a.webp",
    "https://files.manuscdn.com/cabinet.webp",
    "https://buildpelican.com/cdn/shop/files/faucet.png",
    "https://www.buildpelican.com/cdn/shop/files/faucet.png",
    "https://cdn.shopify.com/s/files/1/0624/4476/5324/files/PietraGrey.jpg?v=1",
    "https://d2xsxph8kpxj0f.cloudfront.net/310519663775888316/door-white.webp",
  ];
  const rejected = [
    "https://untrusted.example/floor.webp",
    "https://oldguyscabinetry.com.evil.example/manus-storage/door.webp",
    "https://www.oldguyscabinetry.com.evil.example/textures/oak.webp",
    "https://notoldguyscabinetry.com/manus-storage/door.webp",
    "https://eviloldguyscabinetry.com/door.webp",
    "https://cabinetdealz.com.evil.example/materials/oak.webp",
    "https://notcabinetdealz.com/materials/oak.webp",
    "https://evil.vercel.app/manus-storage/door.webp",
    "https://cabinet-frontend.vercel.app/manus-storage/door.webp",
    "https://cabinet-frontend-git-flooring.vercel.app/textures/oak.png",
    "https://not-cabinet-frontend-abc-cinch-ai-builder.vercel.app/a.webp",
    "https://cabinet-frontend-abc-cinch-ai-builder.vercel.app.evil.example/a.webp",
    "https://evilmanuscdn.com/cabinet.webp",
    "https://manuscdn.com.evil.example/cabinet.webp",
    "https://buildpelican.com.evil.example/cdn/shop/files/faucet.png",
    "https://cdn.shopify.com/s/files/1/0000/0000/0000/files/other-shop.jpg",
    "https://cdn.shopify.com.evil.example/s/files/1/0624/4476/5324/files/x.jpg",
    "https://shopify.com/s/files/1/0624/4476/5324/files/x.jpg",
    "https://evil.cloudfront.net/door.webp",
    "https://d2xsxph8kpxj0f.cloudfront.net.evil.example/door.webp",
    "https://static.wixstatic.com.evil.example/media/036bd4_x.png",
    "http://www.oldguyscabinetry.com/manus-storage/door.webp",
    "https://user:pass@www.oldguyscabinetry.com/manus-storage/door.webp",
    "https://www.oldguyscabinetry.com:8443/manus-storage/door.webp",
    "https://www.oldguyscabinetry.com@evil.example/manus-storage/door.webp",
  ];

  it("accepts Old Guys, CabinetDealz, cabinet-frontend previews, and known manufacturer hosts", () => {
    for (const url of accepted) {
      expect(isAllowedMaterialReferenceUrl(url), url).toBe(true);
      expect(materialUrlSchema.parse(url), url).toBe(url);
    }
  });

  it("rejects untrusted, lookalike, and arbitrary preview hosts", () => {
    for (const url of rejected) {
      expect(isAllowedMaterialReferenceUrl(url), url).toBe(false);
      expect(() => materialUrlSchema.parse(url), url).toThrow(MESSAGE);
    }
  });

  it("accepts a locked-plan payload whose material URLs are on the Old Guys storefront", () => {
    const door = "https://www.oldguyscabinetry.com/manus-storage/doors/white-shaker.webp";
    const counter = "https://oldguyscabinetry.com/manus-storage/pelican/quartz/q.webp";
    const floor = "https://cabinetdealz.com/manus-storage/pelican/f.webp";
    const backsplash = "https://preview.oldguyscabinetry.com/textures/desert-clay.webp";
    const previewDoor = "https://cabinet-frontend-pr-206-cinch-ai-builder.vercel.app/manus-storage/doors/white-shaker.webp";
    const manifestEntry = (id: string, role: string, url: string) => ({
      id, role, label: id, itemIds: [id], referenceUrl: url, referenceSource: "catalog-image" as const, provenance: "x",
    });
    const result = photoRenderProvenanceSchema.safeParse({
      contractVersion: "exact-plan-v1",
      designId: 42,
      designRevision: null,
      planFingerprint: "a".repeat(64),
      geometryLock: "locked-current-plan-with-placed-cabinets-and-openings",
      camera: { position: [1, 2, 3], target: [4, 5, 6], zoom: 1 },
      materials: [
        { role: "cabinet", productId: 12, name: "White Shaker", materialImageUrl: door },
        { role: "countertop", productId: 21, name: "Quartz", materialImageUrl: counter },
        { role: "flooring", productId: 34, name: "Flooring", materialImageUrl: floor },
        { role: "backsplash", productId: 55, name: "Backsplash", materialImageUrl: backsplash },
        { role: "faucet", productId: null, name: null, materialImageUrl: "https://buildpelican.com/cdn/shop/files/faucet.png" },
        { role: "sink", productId: null, name: null, materialImageUrl: "https://cdn.shopify.com/s/files/1/0624/4476/5324/files/sink.jpg" },
      ],
      renderSpecification: {
        perimeterCabinets: { name: "White Shaker", color: "White", doorStyle: "Shaker", productId: 12, materialImageUrl: door },
        islandCabinets: null, perimeterCountertop: null, islandCountertop: null, hardware: "none", appliances: [], glassStackers: [],
      },
      materialManifest: [
        manifestEntry("cabinet:0", "cabinet door/finish", door),
        manifestEntry("cabinet:1", "cabinet door/finish", previewDoor),
        manifestEntry("surface:countertop", "countertop", counter),
        manifestEntry("surface:flooring", "flooring", floor),
        manifestEntry("surface:backsplash", "backsplash", backsplash),
      ],
      missingMaterialInputs: [],
      sourceImageHash: "b".repeat(64),
      generationMethod: "manual-final-review-gemini-nano-banana-v1",
    });
    expect(result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)).toEqual([]);
  });

  it("fetches the same hosts Zod accepts and signs storefront storage keys", async () => {
    signedMock.mockClear();
    await expect(signedReferenceUrl("https://www.oldguyscabinetry.com/manus-storage/pelican/door.webp"))
      .resolves.toBe("https://signed.example/pelican/door.webp");
    await expect(signedReferenceUrl("https://oldguyscabinetry.com/manus-storage/doors/white.webp"))
      .resolves.toBe("https://signed.example/doors/white.webp");
    await expect(signedReferenceUrl("https://cabinetdealz.com/manus-storage/pelican/f.webp"))
      .resolves.toBe("https://signed.example/pelican/f.webp");
    await expect(signedReferenceUrl("https://cabinet-frontend-git-main-cinch-ai-builder.vercel.app/manus-storage/a.webp"))
      .resolves.toBe("https://signed.example/a.webp");
    expect(signedMock).toHaveBeenCalledWith("pelican/door.webp");

    const direct = [
      "https://www.oldguyscabinetry.com/textures/dlc-fr26/grain/chestnut.png",
      "https://preview.oldguyscabinetry.com/textures/oak.webp",
      "https://cabinet-frontend-abc123-cinch-ai-builder.vercel.app/textures/oak.png",
      "https://files.manuscdn.com/cabinet.webp",
      "https://buildpelican.com/cdn/shop/files/faucet.png",
      "https://cdn.shopify.com/s/files/1/0624/4476/5324/files/PietraGrey.jpg",
      "https://d2xsxph8kpxj0f.cloudfront.net/door.webp",
    ];
    for (const url of direct) {
      await expect(signedReferenceUrl(url), url).resolves.toBe(url);
    }
    for (const url of [
      "https://untrusted.example/floor.webp",
      "https://oldguyscabinetry.com.evil.example/manus-storage/door.webp",
      "https://evil.vercel.app/manus-storage/door.webp",
      "https://cdn.shopify.com/s/files/1/0000/0000/0000/files/other.jpg",
      "http://www.oldguyscabinetry.com/textures/oak.webp",
    ]) {
      await expect(signedReferenceUrl(url), url).resolves.toBeNull();
    }
  });

  it("keeps Zod and the Gemini fetch on one allowlist", () => {
    const source = readFileSync(new URL("./designPhotoRenders.ts", import.meta.url), "utf8");
    expect(source).toContain("isAllowedMaterialReferenceUrl(value)");
    expect(source).toContain("if (!isAllowedMaterialReferenceUrl(url)) return null");
    expect(source).toContain("const signed = await signedReferenceUrl(url)");
    const fetchAt = source.indexOf("const response = await fetch(signed,");
    const signedAt = source.lastIndexOf("const signed = await signedReferenceUrl(url)", fetchAt);
    expect(signedAt).toBeGreaterThan(-1);
    expect(signedAt).toBeLessThan(fetchAt);
  });
});
