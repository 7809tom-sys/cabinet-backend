import { describe, expect, it } from "vitest";
import readings from "./__fixtures__/flipBlindLiveReadings.json";
import secondRun from "./__fixtures__/flipBlindLiveReadingsV11.json";
import { replayFlipBlindReading } from "./flipBlindReplay";
import { runFlipBlindPicture } from "./flipBlindTest";
import { buildFlipWallDetection, FLIP_TWO_EIGHTEENS_REASON } from "./flipWallDetection";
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

  it("uses an outlet plate to steady the scale when there is no appliance", () => {
    const boxes = run([["base_cabinet", 30], ["base_cabinet", 36], ["base_cabinet", 36], ["base_cabinet", 30]], 42);
    const sizes = sizeFlipRunFromBoxes(boxes, [], { plateWidths: [(2.75 * 0.005) * 0.88] });
    expect(sizes?.map((size) => size.widthIn)).toEqual([30, 36, 36, 30]);
  });
  it("finds the corner cabinet when its strip was read as part of the base beside it", () => {
    const boxes = run([["base_cabinet", 33], ["range", 30], ["base_cabinet", 18]], 33).map((box) => ({ ...box, saidLeftIn: 24 + box.key, photo: [box.left, 0.6, box.width, 0.2] }));
    const sizes = sizeFlipRunFromBoxes(boxes, ["left"], { cornerX: { left: 0.1 } })!;
    expect(sizes.map(({ leftIn, widthIn, corner }) => [leftIn, widthIn, corner ?? false])).toEqual([[36, 21, false], [57, 30, false], [87, 18, false], [0, 36, true]]);
  });

  const read = (items: Array<[string, number, number, number, number]>) => {
    const at = (inches: number) => 0.1 + (inches / 144) * 0.8;
    const reading = { wall: { length: 144, corners: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]], items: items.map(([kind, left, width, bottom, height]) => ({ kind, label: "cabinet", box: [at(left), 0.9 - ((bottom + height) / 96) * 0.8, (width / 144) * 0.8, (height / 96) * 0.8], left, width, height, bottom })) }, sides: [], plates: [] };
    return buildFlipWallDetection(replayFlipBlindReading(reading), { wallLengthIn: null, suppliedCeilingHeightIn: 96, tapeConfirmed: false }).items;
  };
  it("reads two matching 18s as one B36 and asks the customer to confirm it", () => {
    const items = read([["base_cabinet", 0, 24, 0, 34.5], ["range", 24, 30, 0, 36], ["base_cabinet", 54, 18, 0, 34.5], ["base_cabinet", 72, 18, 0, 34.5], ["base_cabinet", 90, 30, 0, 34.5]]);
    const bases = items.filter((item) => item.kind === "base_cabinet");
    expect(bases.map((item) => item.widthIn)).toEqual([24, 36, 30]);
    expect(bases[1]).toMatchObject({ needsInput: true, needsInputReason: FLIP_TWO_EIGHTEENS_REASON });
  });
  it("reads two short doors over a refrigerator as one bridge cabinet", () => {
    const items = read([["base_cabinet", 0, 24, 0, 34.5], ["range", 24, 30, 0, 36], ["base_cabinet", 54, 24, 0, 34.5], ["refrigerator", 78, 36, 0, 70], ["wall_cabinet", 78, 18, 72, 12], ["wall_cabinet", 96, 18, 72, 12]]);
    const bridges = items.filter((item) => item.kind === "wall_cabinet");
    expect(bridges.map((item) => [item.leftIn, item.widthIn, item.heightIn])).toEqual([[78, 36, 12]]);
  });
});
