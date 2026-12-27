import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import first from "./__fixtures__/flipBlindLiveReadings.json";
import second from "./__fixtures__/flipBlindLiveReadingsV11.json";
import third from "./__fixtures__/flipBlindLiveReadingsV12.json";
import { replayFlipBlindReading } from "./flipBlindReplay";
import { FLIP_BLIND_DIR, loadFlipBlindPictures, runFlipBlindPicture } from "./flipBlindTest";
import { loadFlipGrayPhoto, snapFlipBoxesToSeams } from "./flipSeamFinder";

/** Two fronts that meet at x = 300, each with a door panel, on a 600 x 400 photo. */
async function drawing(grain: number) {
  const data = Buffer.alloc(600 * 400, 210);
  const mark = (x: number, from: number, to: number, value = 150) => { for (let y = from; y < to; y += 1) data[y * 600 + x] = value; };
  for (const x of [100, 300, 500]) mark(x, 100, 340);
  for (const x of [118, 282, 318, 482]) { mark(x, 112, 138); mark(x, 165, 325); }
  let seed = 7;
  if (grain) for (let at = 0; at < data.length; at += 1) { seed = (seed * 1103515245 + 12345) % 2147483648; data[at] = Math.max(0, Math.min(255, data[at]! + ((seed / 2147483648) * 2 - 1) * grain)); }
  return (await loadFlipGrayPhoto(await sharp(data, { raw: { width: 600, height: 400, channels: 1 } }).png().toBuffer()))!;
}
const guess = (from: number, to: number) => replayFlipBlindReading({
  wall: { length: 72, corners: [[0, 0], [1, 0], [1, 1], [0, 1]], items: [{ kind: "base_cabinet", label: "Base", box: [from / 600, 0.25, (to - from) / 600, 0.6], left: 0, width: 30, height: 34.5, bottom: 0 }] }, sides: [], plates: [],
});
const edges = (ai: ReturnType<typeof guess>) => { const [x, , w] = ai.items[0]!.bbox as number[]; return [x! * 600, (x! + w!) * 600]; };

describe("seam finder", () => {
  it.each([0, 8])("moves loose edges onto the seams, not the door panels (grain %i)", async (grain) => {
    const [left, right] = edges(snapFlipBoxesToSeams(guess(105, 295), await drawing(grain)));
    expect(Math.abs(left! - 100)).toBeLessThanOrEqual(1);
    expect(Math.abs(right! - 300)).toBeLessThanOrEqual(1);
  });
  it("leaves the edges alone where the photo shows no line", async () => {
    const blank = { data: Buffer.alloc(600 * 400, 200), width: 600, height: 400 };
    expect(edges(snapFlipBoxesToSeams(guess(105, 295), blank)).map(Math.round)).toEqual([105, 295]);
  });
  it("gives back null for a photo it cannot read", async () => {
    expect(await loadFlipGrayPhoto("data:image/jpeg;base64,AAAA")).toBeNull();
  });
  it("scores all three saved live runs better than the readings alone (77 of 108)", async () => {
    let right = 0;
    for (const reading of [...first, ...second, ...third]) {
      const photo = await loadFlipGrayPhoto(readFileSync(join(FLIP_BLIND_DIR, loadFlipBlindPictures()[reading.index]!.file)));
      const result = await runFlipBlindPicture(reading.index, false, async () => snapFlipBoxesToSeams(replayFlipBlindReading(reading as never), photo!));
      right += result.right;
      if (reading.index === 0) expect(result.misses).toEqual([]);
    }
    expect(right).toBeGreaterThanOrEqual(80);
  }, 60_000);
});
