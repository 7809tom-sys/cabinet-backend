import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { processFlipPhotoBuffer } from "./flipPhoto";

describe("Flip My Kitchen photo processing", () => {
  it("re-encodes a large camera photo without EXIF and bounds the long edge", async () => {
    const source = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: "#d8cfc0" },
    })
      .jpeg()
      .withExif({ IFD0: { Make: "TestCamera", Model: "LocationPhone" } })
      .toBuffer();
    const before = await sharp(source).metadata();
    expect(before.exif).toBeTruthy();

    const processed = await processFlipPhotoBuffer(source);
    const after = await sharp(processed.data).metadata();
    expect(after.exif).toBeUndefined();
    expect(after.width).toBe(2400);
    expect(processed.height).toBe(1600);
    expect(after.format).toBe("jpeg");
  });
});
