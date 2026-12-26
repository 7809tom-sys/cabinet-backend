import { describe, expect, it } from "vitest";
import { renderAutoDesignWallToSvg } from "./flipBenchmarkHarness";
import { scoreFlipBlindPicture } from "./flipBlindScore";

const answer = (code: string, wall: string, offset: number, width: number, visible = true) => ({ code, wall, offset, width, height: 34.5, bottom: 0, visible });
const read = (kind: string, leftIn: number, widthIn: number, label = "") => ({ kind, label, leftIn, widthIn });
const answers = [answer("B24", "top", 0, 24), answer("RANGE-30", "top", 24, 30), answer("ERB36", "right", 0, 36), answer("DW-24", "right", 36, 24), answer("W12", "top", 0, 12), answer("B30", "right", 60, 30, false)];
const back = [read("base_cabinet", 0, 24), read("range", 24, 30), read("wall_cabinet", 0, 12)];
const side = [read("base_cabinet", 0, 36, "ERB36"), read("dishwasher", 36, 24)];

describe("blind picture score", () => {
  it("gives 100% for a perfect reading, whichever wall comes first", () => {
    expect(scoreFlipBlindPicture(answers, [side, back])).toEqual({ right: 5, total: 5, extra: 0, misses: [] });
  });
  it("marks a 12 read as 15 wrong without failing its neighbours", () => {
    const wrong = [back[0]!, back[1]!, read("wall_cabinet", 0, 15)];
    expect(scoreFlipBlindPicture(answers, [wrong, side])).toMatchObject({ right: 4, total: 5, misses: ["top wall W12 (12 in), read as upper 15 in"] });
  });
  it("marks an L read as one long wall wrong", () => {
    const long = [...back, ...side.map((item) => ({ ...item, leftIn: item.leftIn! + 54 }))];
    expect(scoreFlipBlindPicture(answers, [long]).right).toBe(3);
  });
  it("marks a plain base in the corner wrong, and counts invented cabinets", () => {
    expect(scoreFlipBlindPicture(answers, [back, [read("base_cabinet", 0, 36), side[1]!]]).misses).toEqual(["right wall ERB36 (36 in), read as base 36 in"]);
    expect(scoreFlipBlindPicture(answers, [[...back, read("base_cabinet", 60, 18), read("base_cabinet", 80, 18)], side]).extra).toBe(1);
  });
  it("draws no names or sizes on the picture the AI is given", () => {
    const plan = { wallLengthIn: 144, wallHeightIn: 96, items: [{ kind: "base_cabinet", label: "B36", leftIn: 0, widthIn: 36, heightIn: 34.5, bottomIn: 0 }] } as never;
    expect(renderAutoDesignWallToSvg(plan, { blind: true })).not.toMatch(/<text/);
    expect(renderAutoDesignWallToSvg(plan)).toMatch(/B36/);
  });
});
