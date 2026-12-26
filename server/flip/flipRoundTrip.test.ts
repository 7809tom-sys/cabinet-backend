import { describe, expect, it } from "vitest";
import { applyHomography, solveHomography, buildFlipWallDetection } from "../lib/flipWallDetection";
import { resolveFlipDesignerRoom } from "../../shared/flipMyKitchen";
import { buildFlipDesignerLayout } from "./designerLayout";

/** Known kitchens, photographed by a virtual camera, read back, and scored. */
type It = [kind: string, label: string, left: number, width: number, height?: number, bottom?: number];
type W = { id: number; kind: string; label: string; length: number; items: It[] };
const H: Record<string, [number, number]> = { base_cabinet: [34.5, 0], base_filler: [34.5, 0], wall_cabinet: [30, 54], tall_cabinet: [84, 0], refrigerator: [70, 0], range: [36, 0], dishwasher: [34.5, 0], window: [36, 42], hood: [18, 66] };
const back: It[] = [["refrigerator", "Fridge", 0, 36], ["base_cabinet", "B24", 36, 24], ["range", "Range", 60, 30], ["base_cabinet", "B18", 90, 18], ["base_cabinet", "Base 36", 108, 36], ["wall_cabinet", "W24", 36, 24], ["hood", "Hood", 60, 30], ["wall_cabinet", "W18", 90, 18]];
const right: It[] = [["base_cabinet", "Sink base SB36", 36, 36], ["dishwasher", "DW", 72, 24], ["base_cabinet", "B24", 96, 24], ["window", "Window", 36, 36], ["wall_cabinet", "W24", 96, 24]];
const left: It[] = [["tall_cabinet", "Pantry 24", 0, 24], ["base_cabinet", "B36", 24, 36], ["base_cabinet", "B24", 60, 24], ["wall_cabinet", "W36", 24, 36], ["wall_cabinet", "W24", 60, 24]];
const backU: It[] = [["base_cabinet", "Base 36", 0, 36], ["base_cabinet", "B24", 36, 24], ["range", "Range", 60, 30], ["base_cabinet", "B18", 90, 18], ["base_cabinet", "Base 36", 108, 36], ["wall_cabinet", "W24", 36, 24], ["hood", "Hood", 60, 30], ["wall_cabinet", "W18", 90, 18]];
const hutch = (l: number): It => ["wall_cabinet", "Glass hutch", l, 30, 48, 36];
const K: Record<string, W[]> = {
  "Straight": [{ id: 1, kind: "back", label: "Back", length: 144, items: back }],
  "Hutch wall": [{ id: 1, kind: "back", label: "Back", length: 132, items: [["base_cabinet", "B30", 0, 30], ["base_cabinet", "B36", 30, 36], ["base_cabinet", "B36", 66, 36], ["base_cabinet", "B30", 102, 30], hutch(0), hutch(102)] }],
  "L named walls": [{ id: 1, kind: "back", label: "Back", length: 144, items: back }, { id: 2, kind: "right", label: "Right", length: 120, items: right }],
  "L Wall 1 / Wall 2": [{ id: 1, kind: "other", label: "Wall 1", length: 144, items: back }, { id: 2, kind: "other", label: "Wall 2", length: 120, items: right }],
  "U equal legs": [{ id: 1, kind: "back", label: "Back", length: 144, items: backU }, { id: 2, kind: "left", label: "Left", length: 120, items: left }, { id: 3, kind: "right", label: "Right", length: 120, items: right }],
  "U uneven legs": [{ id: 1, kind: "back", label: "Back", length: 144, items: backU }, { id: 2, kind: "left", label: "Left", length: 132, items: left }, { id: 3, kind: "right", label: "Right", length: 120, items: right }],
};
const CAMS: Record<string, number[][]> = { "head-on": [[.05, .08], [.95, .08], [.95, .92], [.05, .92]], "slight angle": [[.05, .05], [.95, .14], [.95, .86], [.05, .95]], "steep angle": [[.05, .02], [.92, .24], [.92, .78], [.05, .98]] };

function photo(w: W, q: number[][]) {
  const h = solveHomography([[0, 0], [w.length, 0], [w.length, 96], [0, 96]], q as never)!;
  const box = (l: number, wd: number, b: number, ht: number) => {
    const p = [[l, 96 - b - ht], [l + wd, 96 - b - ht], [l + wd, 96 - b], [l, 96 - b]].map(([x, y]) => applyHomography(h, [x!, y!])!);
    const xs = p.map((v) => v[0]), ys = p.map((v) => v[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  };
  return w.items.map(([kind, label, l, wd, ht, bt]) => {
    const height = ht ?? H[kind]![0], bottom = bt ?? H[kind]![1];
    const cab = kind.endsWith("_cabinet"), n = wd >= 24 ? 2 : 1;
    return { kind, label, bbox: box(l, wd, bottom, height), confidence: .95, needsInput: false, needsInputReason: "", notes: "", leftIn: 0, widthIn: 0, heightIn: 0, bottomIn: 0,
      fronts: cab ? Array.from({ length: n }, (_, i) => ({ kind: "door", label: "Door", bbox: box(l + (i * wd) / n, wd / n, bottom, height), confidence: .95, needsInput: false, needsInputReason: "" })) : [] };
  });
}

function run(walls: W[], cam: string, tape: boolean) {
  const q = CAMS[cam]!;
  const read = walls.map((w) => {
    const d = buildFlipWallDetection({ wall: { corners: q, ceilingHeightIn: 96, ceilingConfidence: .9, wallConfidence: .95, notes: [], estimatedWallLengthIn: w.length }, items: photo(w, q), fiducials: [], adjacentWalls: [], cameraAngle: "straight_on", isAngleShot: false, angleShotReason: "" } as never,
      { wallLengthIn: tape ? w.length : undefined, suppliedCeilingHeightIn: 96, isAda: false, tapeConfirmed: tape, insideCorner90: walls.length > 1 } as never);
    return { id: w.id, kind: w.kind, label: w.label, photoCount: 1, lengthIn: tape ? w.length : d.estimatedWallLengthIn ?? d.tapeLengthIn, items: d.items.map((x, i) => ({ ...x, id: w.id * 100 + i })) };
  });
  const room = resolveFlipDesignerRoom(read as never); if (!room.ok) throw new Error(room.message);
  const layout = buildFlipDesignerLayout({ width: room.width, depth: room.depth, isAda: false, flipIntake: {} as never, walls: read as never });
  const misses: string[] = []; let total = 0, ok = 0;
  const side: Record<number, string> = { 1: "top" };
  for (const w of walls) if (w.id > 1) side[w.id] = w.kind === "left" ? "left" : "right";
  for (const w of walls) {
    const got = layout.placedCabinets.filter((c) => c.wallId === side[w.id]);
    for (const [kind, label, l, wd, ht, bt] of w.items) {
      if (kind === "window") continue;
      total++;
      if (label === "Base 36" && walls.length > 1) {
        // The corner rule: one ERB36, 36 in on both walls, turned into its corner.
        const x = l === 0 ? 0 : w.length - 36;
        const corner = layout.placedCabinets.find((c) => c.masterCode === "ERB36" && c.x === x && c.y === 0 && c.width === 36 && c.depth === 36 && c.rotation === (l === 0 ? 0 : 90));
        if (corner) ok++; else misses.push(`${w.label}/corner is not ERB36: ${layout.placedCabinets.map((c) => c.masterCode).join(" ")}`);
        continue;
      }
      const along = side[w.id] === "left" ? w.length - l - wd : l;
      const want = kind === "wall_cabinet" || kind === "hood" ? "wall" : "floor";
      const c = got.filter((g) => (g.placement === "wall") === (want === "wall")).sort((a, b) => Math.abs(a.wallOffset + a.width / 2 - along - wd / 2) - Math.abs(b.wallOffset + b.width / 2 - along - wd / 2))[0];
      const h = ht ?? H[kind]![0], b = bt ?? H[kind]![1];
      const bad: string[] = [];
      if (!c || Math.abs(c.wallOffset + c.width / 2 - along - wd / 2) > 9) bad.push("missing");
      else { if (Math.abs(c.width - wd) > .5) bad.push(`width ${c.width}`); if (Math.abs(c.wallOffset - along) > 1) bad.push(`at ${c.wallOffset} not ${along}`); if (want === "wall" && kind !== "hood" && (Math.abs(c.height - h) > 1 || Math.abs((c.mountBottom ?? 0) - b) > 1)) bad.push(`h ${c.height}@${c.mountBottom}`); }
      if (bad.length) misses.push(`${w.label}/${label} ${wd}": ${bad.join(", ")}`); else ok++;
    }
  }
  const extra = layout.placedCabinets.length - total;
  return { ok, total, extra, misses, placed: layout.placedCabinets.map((c) => `${c.wallId}:${c.masterCode}@${c.wallOffset}`) };
}

/** The AI's own photo reading is not covered: it needs the live vision benchmark. */
describe("Flip round trip: known kitchen in, same kitchen out", () => {
  for (const tape of [true, false]) for (const cam of Object.keys(CAMS)) {
    it.each(Object.keys(K))(`scores 100%: ${tape ? "taped" : "not taped"}, ${cam}, %s`, (name) => {
      const result = run(K[name]!, cam, tape);
      expect(result.misses).toEqual([]);
      expect(result.extra).toBe(0);
      expect(result.ok).toBe(result.total);
    });
  }
});
