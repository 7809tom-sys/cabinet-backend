/** Turn a saved Gemini reading back into the reply Flip received, so fixes can be checked without asking Gemini again. */
import type { FlipDetectionAiResult } from "./flipWallDetection";
import type { FlipBlindDetail } from "./flipBlindTest";

export function replayFlipBlindReading(gemini: FlipBlindDetail["gemini"]): FlipDetectionAiResult {
  const items = (wall: FlipBlindDetail["gemini"]["wall"]) => wall.items.map((item) => ({
    kind: item.kind, label: item.label, bbox: item.box, confidence: 0.9, needsInput: false, needsInputReason: "", fronts: [], notes: "",
    leftIn: item.left, widthIn: item.width, heightIn: item.height, bottomIn: item.bottom,
  }));
  return {
    wall: { corners: gemini.wall.corners.map((corner) => [...corner]), ceilingHeightIn: 96, ceilingConfidence: 0.8, wallConfidence: 0.9, notes: [], estimatedWallLengthIn: gemini.wall.length },
    items: items(gemini.wall),
    fiducials: gemini.plates.map((bbox) => ({ kind: "outlet_plate", bbox, confidence: 0.8 })),
    adjacentWalls: gemini.sides.map((side) => ({
      side: side.side, label: `${side.side} wall`, cornerAngleDeg: 90, corners: side.corners.map((corner) => [...corner]),
      estimatedWallLengthIn: side.length, wallConfidence: 0.8, items: items(side),
    })),
  } as unknown as FlipDetectionAiResult;
}
