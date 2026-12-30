/**
 * Blind test of Flip's photo reading, run by the website with its own Gemini key.
 * Gemini gets the picture and nothing else. The answer key is only opened to grade
 * its reply. One picture per call, so a request never waits on fifty readings.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ENV } from "../_core/env";
import { scoreFlipBlindPicture, type FlipBlindAnswer, type FlipBlindScore } from "./flipBlindScore";
import { buildFlipWallDetection, detectFlipWallWithAi, FLIP_WALL_DETECTION_PROMPT_VERSION } from "./flipWallDetection";

export type FlipBlindPicture = {
  file: string;
  kitchen: string;
  shot: string;
  walls: Array<{ kind: string; lengthIn: number }>;
  answers: FlipBlindAnswer[];
};
export type FlipBlindResult = FlipBlindScore & { index: number; kitchen: string; shot: string; perfect: boolean; promptVersion: string; detail: FlipBlindDetail };
type Reading = { kind: string; label: string; box: number[]; left: number; width: number; height: number; bottom: number };
type WallReading = { length: number; corners: readonly (readonly number[])[]; items: Reading[] };
/** What Gemini answered before any clean-up, and what Flip made of it. */
export type FlipBlindDetail = {
  answers: string[];
  gemini: { wall: WallReading; sides: Array<WallReading & { side: string }>; plates: number[][] };
  flip: Array<{ length: number | null; items: string[] }>;
};

export const FLIP_BLIND_DIR = join(process.cwd(), "test-assets", "flip-blind");
let cached: FlipBlindPicture[] | null = null;

export function loadFlipBlindPictures(dir = FLIP_BLIND_DIR): FlipBlindPicture[] {
  if (cached && dir === FLIP_BLIND_DIR) return cached;
  const file = join(dir, "answer-key.json");
  if (!existsSync(file)) throw new Error("The blind test pictures are not on this server.");
  const pictures = JSON.parse(readFileSync(file, "utf8")) as FlipBlindPicture[];
  if (dir === FLIP_BLIND_DIR) cached = pictures;
  return pictures;
}

/** What the AI is allowed to know. Nothing here may come from the answer key unless `measured`. */
export function flipBlindRequest(picture: FlipBlindPicture, measured: boolean, dir = FLIP_BLIND_DIR) {
  return {
    imageDataUrl: `data:image/jpeg;base64,${readFileSync(join(dir, picture.file)).toString("base64")}`,
    wallLabel: "Wall 1",
    wallKind: "other",
    wallLengthIn: measured ? picture.walls[0]!.lengthIn : null,
    ceilingHeightIn: null,
  };
}

export async function runFlipBlindPicture(index: number, measured: boolean, detect: typeof detectFlipWallWithAi = detectFlipWallWithAi): Promise<FlipBlindResult> {
  if (detect === detectFlipWallWithAi && !ENV.geminiApiKey) throw new Error("GEMINI_API_KEY is not set on this server.");
  const picture = loadFlipBlindPictures()[index];
  if (!picture) throw new Error("That test picture does not exist.");
  const request = flipBlindRequest(picture, measured);
  const ai = await detect(request);
  const found = buildFlipWallDetection(ai, { wallLengthIn: request.wallLengthIn, suppliedCeilingHeightIn: null, tapeConfirmed: measured });
  const score = scoreFlipBlindPicture(picture.answers, [found.items, ...found.adjacentWalls.map((wall) => wall.items)]);
  const round = (value: number | null | undefined, digits = 1) => Number((value ?? 0).toFixed(digits));
  const reading = (wall: { corners: readonly (readonly number[])[]; estimatedWallLengthIn?: number }, items: typeof ai.items): WallReading => ({
    length: round(wall.estimatedWallLengthIn),
    corners: wall.corners.map((corner) => corner.map((value) => round(value, 4))),
    items: items.map((item) => ({
      kind: item.kind, label: item.label, box: ((item as { aiBbox?: number[] }).aiBbox ?? item.bbox).map((value) => round(value, 4)),
      left: round(item.leftIn), width: round(item.widthIn), height: round(item.heightIn), bottom: round(item.bottomIn),
    })),
  });
  const line = (item: { kind: string; label: string; leftIn: number | null; widthIn: number | null; fronts: readonly { kind: string; widthIn: number | null; heightIn: number | null }[] }) =>
    `${item.kind} ${item.label} ${round(item.widthIn)}@${round(item.leftIn)}${item.fronts.length > 0 ? ` [${item.fronts.map((front) => `${front.kind === "door" ? "door" : "drawer"} ${round(front.widthIn, 3)}x${round(front.heightIn, 3)}`).join(", ")}]` : ""}`;
  const detail: FlipBlindDetail = {
    answers: picture.answers.map((answer) => `${answer.wall} ${answer.code}@${round(answer.offset)}${answer.visible ? "" : " (partly shown)"}`),
    gemini: {
      wall: reading(ai.wall, ai.items),
      sides: (ai.adjacentWalls ?? []).map((wall) => ({ side: wall.side, ...reading(wall, wall.items) })),
      plates: (ai.fiducials ?? []).map((plate) => plate.bbox.map((value) => round(value, 4))),
    },
    flip: [
      { length: found.tapeLengthIn ?? found.estimatedWallLengthIn, items: found.items.map(line) },
      ...found.adjacentWalls.map((wall) => ({ length: wall.tapeLengthIn ?? wall.estimatedWallLengthIn, items: wall.items.map(line) })),
    ],
  };
  return {
    detail,
    index,
    kitchen: picture.kitchen,
    shot: picture.shot,
    ...score,
    perfect: score.right === score.total && score.extra === 0,
    promptVersion: FLIP_WALL_DETECTION_PROMPT_VERSION,
  };
}
