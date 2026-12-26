import { describe, expect, it } from "vitest";
import { flipBlindRequest, loadFlipBlindPictures, runFlipBlindPicture } from "./flipBlindTest";

const empty = { wall: { corners: [[0, 0], [1, 0], [1, 1], [0, 1]], ceilingHeightIn: 96, ceilingConfidence: 0.9, wallConfidence: 0.9, notes: [], estimatedWallLengthIn: 144 }, items: [], fiducials: [], adjacentWalls: [], cameraAngle: "straight_on", isAngleShot: false, angleShotReason: "" };

describe("blind test on the website", () => {
  it("has 50 pictures and every one can be graded", () => {
    const pictures = loadFlipBlindPictures();
    expect(pictures).toHaveLength(50);
    for (const picture of pictures) expect(picture.answers.some((answer) => answer.visible)).toBe(true);
  });
  it("tells the AI nothing but the picture", () => {
    for (const picture of loadFlipBlindPictures()) {
      const { imageDataUrl, ...rest } = flipBlindRequest(picture, false);
      expect(imageDataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
      expect(rest).toEqual({ wallLabel: "Wall 1", wallKind: "other", wallLengthIn: null, ceilingHeightIn: null });
    }
    expect(flipBlindRequest(loadFlipBlindPictures()[0]!, true).wallLengthIn).toBe(144);
  });
  it("scores a reading that found nothing as all missed", async () => {
    const result = await runFlipBlindPicture(0, false, async () => empty as never);
    expect(result).toMatchObject({ right: 0, perfect: false, index: 0 });
    expect(result.misses).toHaveLength(result.total);
  });
});
