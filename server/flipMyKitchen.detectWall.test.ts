import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { detectionStaleReasons, tapeConfirmedFlipDetectionLengthIn } from "./routers/flipMyKitchen";
import { detectFlipWallWithAi } from "./lib/flipWallDetection";
import { invokeLLM } from "./_core/llm";

vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn() }));

const mockInvokeLLM = vi.mocked(invokeLLM);

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("Flip My Kitchen photo-only wall detection", () => {
  it("runs detectWall from a photo without requiring a tape-confirmed length", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("detectWall: protectedProcedure");
    expect(source).toContain("Add a photo for ${wall.label} before detecting it.");
    expect(source).not.toContain(
      "Measure ${wall.label} with a tape measure and check the confirmation before detecting it.",
    );
    expect(source).not.toContain("A tape-measured wall length is required before detection.");
    expect(source).toContain("wallLengthIn: suppliedWallLength ?? undefined");
    expect(source).toContain("prepared.estimatedWallLengthIn");
    expect(source).toContain("tapeConfirmed: false");
    expect(source).toContain("lengthIn: estimatedLength.toFixed(3)");
  });

  it("does not mark an unconfirmed photo-estimated detection stale when lengths match", () => {
    const reasons = detectionStaleReasons(
      {
        status: "complete",
        tapeLengthIn: "118.500",
        photoId: 9,
        ceilingHeightIn: "96.000",
      },
      {
        lengthIn: "118.500",
        tapeConfirmed: false,
      },
      { ceilingHeightIn: "96.000" },
      9,
    );
    expect(reasons).toEqual([]);
  });

  it("marks detection stale when the photo changed or the wall length moved by more than half an inch", () => {
    expect(
      detectionStaleReasons(
        {
          status: "complete",
          tapeLengthIn: "120.000",
          photoId: 9,
          ceilingHeightIn: "96.000",
        },
        {
          lengthIn: "120.000",
          tapeConfirmed: false,
        },
        { ceilingHeightIn: "96.000" },
        11,
      ),
    ).toContain("The wall photo changed since detection.");

    expect(
      detectionStaleReasons(
        {
          status: "complete",
          tapeLengthIn: "120.000",
          photoId: 9,
          ceilingHeightIn: "96.000",
        },
        {
          lengthIn: "121.000",
          tapeConfirmed: false,
        },
        { ceilingHeightIn: "96.000" },
        9,
      ),
    ).toContain("The wall length changed since detection.");

    expect(
      detectionStaleReasons(
        {
          status: "complete",
          tapeLengthIn: "120.000",
          photoId: 9,
          ceilingHeightIn: "96.000",
        },
        {
          lengthIn: "120.400",
          tapeConfirmed: true,
        },
        { ceilingHeightIn: "96.000" },
        9,
      ),
    ).toEqual([]);
  });

  it("still requires a photo on the wall being detected and does not require detecting empty walls", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("Add a photo for ${wall.label} before detecting it.");
    expect(source).toContain("resolveFlipDesignerRoom");
    expect(source).not.toContain("walls.length < 2");
  });

  it("keeps tape-confirmed detection wired to the supplied wall length", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const detector = read("server/lib/flipWallDetection.ts");
    expect(source).toContain("tapeConfirmedFlipDetectionLengthIn(wall)");
    expect(source).toContain("wallLengthIn: suppliedWallLength ?? undefined");
    expect(detector).toContain("The customer tape-measured this wall's width at");
    expect(detector).toContain("const estimatedFromPhoto = suppliedWallLengthIn == null;");
    expect(detector).not.toContain("A tape-measured wall length is required before detection.");
  });

  it("returns angle-shot warning fields on detectWall and the saved project detection payload", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const layout = read("shared/flipLayout.ts");
    expect(source).toContain("isAngleShot: prepared.isAngleShot");
    expect(source).toContain("cameraAngle: prepared.cameraAngle");
    expect(source).toContain("angleWarning: prepared.angleWarning");
    expect(source).toContain("warnings: prepared.warnings");
    expect(source).toContain("detectionSummary: flipDetectionSummary(prepared, prepared.designSuggestions)");
    expect(source).toContain("withFlipAngleDetectionNotes(prepared.notes, prepared)");
    expect(source).toContain("withFlipCornerDetectionNotes");
    expect(source).toContain("readFlipAngleFromNotes");
    expect(source).toContain("cornerAngles: prepared.adjacentWalls.map((adjacent) => adjacent.cornerAngleDeg)");
    expect(source).toContain("Wall detection timed out before the AI finished reading this photo. Try again.");
    expect(layout).toContain("angleWarning: string | null");
    expect(layout).toContain("isAngleShot: boolean");
    expect(layout).toContain("detectionSummary: FlipDetectionSummary");
  });

  it("exposes designSuggestions on detectWall, detectionSummary, and the getProject wall payload", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const layout = read("shared/flipLayout.ts");
    const detector = read("server/lib/flipWallDetection.ts");
    expect(source).toContain("designSuggestions: prepared.designSuggestions");
    expect(source).toContain("flipDetectionSummary(prepared, prepared.designSuggestions)");
    expect(source).toContain("designSuggestions: detection?.designSuggestions ?? []");
    expect(source).toContain("buildFlipDesignSuggestions(items)");
    expect(detector).toContain("buildFlipDesignSuggestions(calibrated.items)");
    expect(layout).toContain("designSuggestions: FlipDesignSuggestion[]");
    expect(layout).toContain('kind: FlipDesignSuggestionKind');
  });
});

describe("detectWall tape-confirmed length gating", () => {
  beforeEach(() => {
    mockInvokeLLM.mockReset();
    mockInvokeLLM.mockResolvedValue({
      id: "test",
      created: 0,
      model: "test-model",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: JSON.stringify({
              wall: {
                corners: [
                  [0.1, 0.1],
                  [0.9, 0.1],
                  [0.9, 0.9],
                  [0.1, 0.9],
                ],
                ceilingHeightIn: 96,
                ceilingConfidence: 0.8,
                wallConfidence: 0.9,
                notes: [],
                estimatedWallLengthIn: 118,
              },
              items: [],
              fiducials: [],
              adjacentWalls: [],
            }),
          },
          finish_reason: "stop",
        },
      ],
    });
  });

  it("does not pass an unconfirmed stored 110 in length into detection or calibration", async () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("const suppliedWallLength = tapeConfirmedFlipDetectionLengthIn(wall);");
    expect(source).toContain("wallLengthIn: suppliedWallLength ?? undefined");
    expect(source).not.toContain("wallLengthIn: wallLength != null && wallLength > 0 ? wallLength : null");

    expect(
      tapeConfirmedFlipDetectionLengthIn({ lengthIn: 110, tapeConfirmed: false }),
    ).toBeNull();
    expect(
      tapeConfirmedFlipDetectionLengthIn({ lengthIn: "110.000", tapeConfirmed: false }),
    ).toBeNull();
    expect(
      tapeConfirmedFlipDetectionLengthIn({ lengthIn: 110, tapeConfirmed: null }),
    ).toBeNull();
    expect(tapeConfirmedFlipDetectionLengthIn({ lengthIn: 110 })).toBeNull();

    const wallLengthIn =
      tapeConfirmedFlipDetectionLengthIn({ lengthIn: 110, tapeConfirmed: false }) ?? undefined;
    expect(wallLengthIn).toBeUndefined();

    await detectFlipWallWithAi({
      imageDataUrl: "data:image/jpeg;base64,AAAA",
      wallLabel: "Back wall",
      wallKind: "back",
      wallLengthIn,
      ceilingHeightIn: 96,
    });
    const call = mockInvokeLLM.mock.calls[0]![0];
    const userContent = call.messages[1]?.content;
    expect(Array.isArray(userContent)).toBe(true);
    if (!Array.isArray(userContent)) throw new Error("Expected multimodal content");
    const text = userContent.find(
      (part) => typeof part === "object" && part.type === "text",
    ) as { type: "text"; text: string } | undefined;
    expect(text?.text).toContain("No wall length was supplied");
    expect(text?.text).not.toContain("tape-measured this wall's width at 110");
    expect(text?.text).not.toContain("Echo that width");
  });

  it("passes a tape-confirmed 110 in length into detection", async () => {
    expect(
      tapeConfirmedFlipDetectionLengthIn({ lengthIn: 110, tapeConfirmed: true }),
    ).toBe(110);
    expect(
      tapeConfirmedFlipDetectionLengthIn({ lengthIn: "110.000", tapeConfirmed: true }),
    ).toBe(110);

    const wallLengthIn =
      tapeConfirmedFlipDetectionLengthIn({ lengthIn: 110, tapeConfirmed: true }) ?? undefined;
    expect(wallLengthIn).toBe(110);

    await detectFlipWallWithAi({
      imageDataUrl: "data:image/jpeg;base64,AAAA",
      wallLabel: "Back wall",
      wallKind: "back",
      wallLengthIn,
      ceilingHeightIn: 96,
    });
    const call = mockInvokeLLM.mock.calls[0]![0];
    const userContent = call.messages[1]?.content;
    expect(Array.isArray(userContent)).toBe(true);
    if (!Array.isArray(userContent)) throw new Error("Expected multimodal content");
    const text = userContent.find(
      (part) => typeof part === "object" && part.type === "text",
    ) as { type: "text"; text: string } | undefined;
    expect(text?.text).toContain("The customer tape-measured this wall's width at 110 inches");
    expect(text?.text).toContain("Echo that width");
  });
});
