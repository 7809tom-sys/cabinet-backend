/**
 * Blind test of Flip's photo reading. Gemini gets the picture and nothing else;
 * the answer key is only opened here, after it has replied.
 *
 *   GEMINI_API_KEY=... npx tsx scripts/flip-blind-score.ts PICTURE_DIR [--measured] [--only=1-5]
 *
 * --measured also gives it the real back wall length, like a customer who used a tape.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scoreFlipBlindPicture, type FlipBlindAnswer } from "../server/lib/flipBlindScore";
import { buildFlipWallDetection, detectFlipWallWithAi } from "../server/lib/flipWallDetection";

type Picture = { file: string; kitchen: string; shot: string; walls: Array<{ kind: string; lengthIn: number }>; answers: FlipBlindAnswer[] };
const dir = process.argv[2];
if (!dir) throw new Error("Give the picture folder.");
const measured = process.argv.includes("--measured");
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split("-").map(Number);
const pictures = (JSON.parse(readFileSync(join(dir, "answer-key.json"), "utf8")) as Picture[]).filter((_, index) => !only || (index + 1 >= only[0]! && index + 1 <= (only[1] ?? only[0]!)));

const results: unknown[] = [];
let right = 0, total = 0, perfect = 0, failed = 0;
for (const picture of pictures) {
  const wallLengthIn = measured ? picture.walls[0]!.lengthIn : null;
  try {
    const ai = await detectFlipWallWithAi({
      imageDataUrl: `data:image/jpeg;base64,${readFileSync(join(dir, picture.file)).toString("base64")}`,
      wallLabel: "Wall 1", wallKind: "other", wallLengthIn, ceilingHeightIn: null,
    });
    const found = buildFlipWallDetection(ai, { wallLengthIn, suppliedCeilingHeightIn: null, tapeConfirmed: measured });
    const score = scoreFlipBlindPicture(picture.answers, [found.items, ...found.adjacentWalls.map((wall) => wall.items)]);
    right += score.right; total += score.total;
    if (score.right === score.total && score.extra === 0) perfect += 1;
    results.push({ file: picture.file, kitchen: picture.kitchen, shot: picture.shot, ...score });
    console.log(`${picture.file} ${picture.kitchen}, ${picture.shot}: ${score.right}/${score.total}${score.extra ? `, ${score.extra} invented` : ""}${score.misses.length ? ` | missed: ${score.misses.join("; ")}` : ""}`);
  } catch (error) {
    failed += 1;
    total += picture.answers.filter((answer) => answer.visible).length;
    results.push({ file: picture.file, error: String(error) });
    console.log(`${picture.file} FAILED: ${error instanceof Error ? error.message : error}`);
  }
}
console.log(`\nSCORE ${total ? ((right / total) * 100).toFixed(1) : 0}% (${right}/${total}). Perfect pictures: ${perfect}/${pictures.length}. Failed: ${failed}. ${measured ? "Back wall measured." : "No measurements given."}`);
writeFileSync(join(dir, `score-${measured ? "measured" : "blind"}.json`), JSON.stringify(results, null, 1));
