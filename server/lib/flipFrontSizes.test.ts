import { describe, expect, it } from "vitest";
import { sizeFrontsFromCabinets, type FlipPreparedItem } from "./flipWallDetection";

const front = (kind: "door" | "drawer_front", bbox: number[], extra = {}) => ({
  uid: String(Math.random()), kind, label: kind, widthIn: 5, heightIn: 5, confidence: 0.9, source: "ai" as const, needsInput: false, needsInputReason: null, tapeConfirmed: false, bbox, ...extra,
});
const b36 = (extra = {}) => ({
  kind: "base_cabinet", label: "B36", leftIn: 0, widthIn: 36, heightIn: 34.5, bottomIn: 0, tapeConfirmed: false, bbox: [0.2, 0.5, 0.36, 0.345],
  fronts: [front("drawer_front", [0.2025, 0.5, 0.175, 0.06]), front("drawer_front", [0.3825, 0.5, 0.175, 0.06]), front("door", [0.2025, 0.565, 0.175, 0.235]), front("door", [0.3825, 0.565, 0.175, 0.235])],
  ...extra,
}) as unknown as FlipPreparedItem;
const sizes = (item: FlipPreparedItem) => item.fronts.map((entry) => [entry.widthIn, entry.heightIn]);

describe("door and drawer sizes from the photo", () => {
  it("sizes every front of a B36 against the corrected cabinet", () => {
    const item = b36();
    sizeFrontsFromCabinets([item]);
    expect(sizes(item)).toEqual([[17.5, 6], [17.5, 6], [17.5, 23.5], [17.5, 23.5]]);
  });
  it("follows the cabinet when its width is corrected", () => {
    const item = b36({ widthIn: 33 });
    sizeFrontsFromCabinets([item]);
    expect(item.fronts[0]!.widthIn).toBe(16);
  });
  it("gives the same heights when the photo box leaves out the toe kick", () => {
    const item = b36({ bbox: [0.2, 0.5, 0.36, 0.3] });
    sizeFrontsFromCabinets([item]);
    expect(sizes(item)[2]).toEqual([17.5, 23.5]);
  });
  it("never changes a size the customer confirmed", () => {
    const item = b36();
    item.fronts[0] = { ...item.fronts[0]!, widthIn: 35.25, heightIn: 6.25, tapeConfirmed: true };
    sizeFrontsFromCabinets([item]);
    expect(sizes(item)[0]).toEqual([35.25, 6.25]);
  });
});
