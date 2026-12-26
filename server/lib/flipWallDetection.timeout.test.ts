import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  FLIP_WALL_DETECTION_MAX_RETRIES,
  FLIP_WALL_DETECTION_TIMEOUT_MS,
  isFlipDetectionTimeoutError,
} from "./flipWallDetection";
import { userFacingDetectionError } from "../routers/flipMyKitchen";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("Flip wall detection timeout safety net", () => {
  it("gives Gemini a 90s budget and does not hide a timeout as a bad photo", () => {
    expect(FLIP_WALL_DETECTION_TIMEOUT_MS).toBe(90_000);
    expect(FLIP_WALL_DETECTION_MAX_RETRIES).toBe(1);
    const detector = read("server/lib/flipWallDetection.ts");
    const llm = read("server/_core/llm.ts");
    expect(detector).toContain("timeoutMs: FLIP_WALL_DETECTION_TIMEOUT_MS");
    expect(detector).not.toContain("timeoutMs: 25_000");
    expect(llm).toContain("A timeout already consumed the full budget");

    const timeout = new Error("The operation was aborted due to timeout");
    timeout.name = "TimeoutError";
    expect(isFlipDetectionTimeoutError(timeout)).toBe(true);
    expect(userFacingDetectionError(timeout)).toBe(
      "Wall detection timed out before the AI finished reading this photo. Try again.",
    );
    expect(userFacingDetectionError(timeout)).not.toContain("clearer, straight-on photo");
  });
});
