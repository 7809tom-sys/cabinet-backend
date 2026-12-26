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
export type FlipBlindResult = FlipBlindScore & { index: number; kitchen: string; shot: string; perfect: boolean; promptVersion: string };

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
  return {
    index,
    kitchen: picture.kitchen,
    shot: picture.shot,
    ...score,
    perfect: score.right === score.total && score.extra === 0,
    promptVersion: FLIP_WALL_DETECTION_PROMPT_VERSION,
  };
}
