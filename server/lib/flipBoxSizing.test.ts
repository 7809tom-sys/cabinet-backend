import { describe, expect, it } from "vitest";
import readings from "./__fixtures__/flipBlindLiveReadings.json";
import secondRun from "./__fixtures__/flipBlindLiveReadingsV11.json";
import { replayFlipBlindReading } from "./flipBlindReplay";
import { runFlipBlindPicture } from "./flipBlindTest";
import { sizeFlipRunFromBoxes, type FlipRunBox } from "./flipBoxSizing";

const replay = (index: number) => {
  const reading = readings.find((entry) => entry.index === index)!;
  return runFlipBlindPicture(index, false, async () => replayFlipBlindReading(reading as never));
};
const run = (pieces: Array<[string, number]>, said: number, scale = 0.005): FlipRunBox[] => {
  let left = 0.1;
  return pieces.map(([kind, width], key) => {
    const box = { key, kind, label: kind, left, width: width * scale, saidLeftIn: key * said, saidWidthIn: kind === "base_cabinet" ? said : width };
    left += box.width;
    return box;
  });
};

describe("sizes measured from the photo boxes", () => {
  it("reads the straight kitchen perfectly from Gemini's real boxes, though its inches were wrong", async () => {
    const result = await replay(0);
    expect(result.misses).toEqual([]);
    expect(result.extra).toBe(0);
    expect(result.detail.flip[0]!.length).toBe(144);
  });
  it("gets the back wall of the U right, corner strips included", async () => {
    const result = await replay(44);
    expect(result.misses.filter((miss) => miss.startsWith("top"))).toEqual([]);
    expect(result.detail.flip[0]!.length).toBe(144);
    expect(result.detail.flip[0]!.items.filter((item) => item.includes("Easy Reach 36"))).toHaveLength(2);
  });
  it("does better than the inches did on the five saved readings (21 of 36)", async () => {
    let right = 0;
    for (const reading of readings) right += (await replay(reading.index)).right;
    expect(right).toBeGreaterThanOrEqual(27);
  });
  it("joins two halves under one sink into one sink base", async () => {
    for (const index of [0, 44]) {
      const reading = secondRun.find((entry) => entry.index === index)!;
      const result = await runFlipBlindPicture(index, false, async () => replayFlipBlindReading(reading as never));
      expect(result.misses.filter((miss) => miss.startsWith("top"))).toEqual([]);
    }
  });
  it("uses the range as the ruler and ignores guessed inches", () => {
    const sizes = sizeFlipRunFromBoxes(run([["base_cabinet", 24], ["range", 30], ["base_cabinet", 18], ["base_cabinet", 36]], 30), []);
    expect(sizes?.map((size) => size.widthIn)).toEqual([24, 30, 18, 36]);
  });
  it("sizes a run with no appliance from its proportions", () => {
    const sizes = sizeFlipRunFromBoxes(run([["base_cabinet", 30], ["base_cabinet", 36], ["base_cabinet", 36], ["base_cabinet", 30]], 33), []);
    expect(sizes?.map((size) => size.widthIn)).toEqual([30, 36, 36, 30]);
  });
  it("refuses stacked boxes, a hole in the run and rulers that disagree", () => {
    const good = run([["base_cabinet", 24], ["range", 30], ["base_cabinet", 18]], 30);
    expect(sizeFlipRunFromBoxes(good.map((box) => ({ ...box, left: 0.1 })), [])).toBeNull();
    expect(sizeFlipRunFromBoxes(good.map((box, index) => (index === 2 ? { ...box, left: box.left + 0.4 } : box)), [])).toBeNull();
    const two = run([["range", 30], ["base_cabinet", 18], ["dishwasher", 24]], 30);
    expect(sizeFlipRunFromBoxes(two.map((box, index) => (index === 2 ? { ...box, width: box.width * 1.4 } : box)), [])).toBeNull();
  });
});
