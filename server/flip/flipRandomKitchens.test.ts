import { describe, expect, it } from "vitest";
import { applyHomography, solveHomography, buildFlipWallDetection } from "../lib/flipWallDetection";
import { resolveFlipDesignerRoom } from "../../shared/flipMyKitchen";
import { buildFlipDesignerLayout } from "./designerLayout";

/**
 * Random kitchens with known sizes are photographed by a virtual camera, read back,
 * and scored. This covers the measuring code. It does not cover the AI's eyes: for
 * that, run scripts/flip-blind-score.ts.
 */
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

let NOISE = 0; let js = 1; const jr = () => { js ^= js << 13; js >>>= 0; js ^= js >>> 17; js ^= js << 5; js >>>= 0; return (js / 4294967296 - 0.5) * 2 * NOISE; };
function photo(w: W, q: number[][]) {
  const h = solveHomography([[0, 0], [w.length, 0], [w.length, 96], [0, 96]], q as never)!;
  const box = (l: number, wd: number, b: number, ht: number) => {
    const p = [[l, 96 - b - ht], [l + wd, 96 - b - ht], [l + wd, 96 - b], [l, 96 - b]].map(([x, y]) => applyHomography(h, [x!, y!])!);
    const xs = p.map((v) => v[0]), ys = p.map((v) => v[1]);
    const x0 = Math.min(...xs) + jr(), y0 = Math.min(...ys) + jr(), x1 = Math.max(...xs) + jr(), y1 = Math.max(...ys) + jr(); return [x0, y0, x1 - x0, y1 - y0];
  };
  return w.items.map(([kind, label, l, wd, ht, bt]) => {
    const height = ht ?? H[kind]![0], bottom = bt ?? H[kind]![1];
    const cab = kind.endsWith("_cabinet"), n = wd >= 24 ? 2 : 1;
    return { kind, label, bbox: box(l, wd, bottom, height), confidence: .95, needsInput: false, needsInputReason: "", notes: "", leftIn: 0, widthIn: 0, heightIn: 0, bottomIn: 0,
      fronts: cab ? Array.from({ length: n }, (_, i) => ({ kind: "door", label: "Door", bbox: box(l + (i * wd) / n, wd / n, bottom, height), confidence: .95, needsInput: false, needsInputReason: "" })) : [] };
  });
}

function run(walls: W[], cam: string, tape: boolean, onePhoto = false) {
  const q = CAMS[cam]!;
  const read = walls.map((w) => {
    const d = buildFlipWallDetection({ wall: { corners: q, ceilingHeightIn: 96, ceilingConfidence: .9, wallConfidence: .95, notes: [], estimatedWallLengthIn: w.length }, items: photo(w, q), fiducials: [], adjacentWalls: [], cameraAngle: "straight_on", isAngleShot: false, angleShotReason: "" } as never,
      { wallLengthIn: tape ? w.length : undefined, suppliedCeilingHeightIn: 96, isAda: false, tapeConfirmed: tape } as never);
    return { id: w.id, kind: w.kind, label: w.label, photoCount: 1, lengthIn: tape ? w.length : d.estimatedWallLengthIn ?? d.tapeLengthIn, items: d.items.map((x, i) => ({ ...x, id: w.id * 100 + i })) };
  });
  if (onePhoto && walls.length > 1) {
    const w0 = walls[0]!;
    const plane = (w: W) => ({ corners: q, ceilingHeightIn: 96, ceilingConfidence: .9, wallConfidence: .95, notes: [], estimatedWallLengthIn: w.length });
    const d = buildFlipWallDetection({ wall: plane(w0), items: photo(w0, q), fiducials: [], cameraAngle: "straight_on", isAngleShot: false, angleShotReason: "",
      adjacentWalls: walls.slice(1).map((w) => ({ ...plane(w), side: w.kind, cornerAngleDeg: 90, label: w.kind + " wall", items: photo(w, q) })) } as never,
      { wallLengthIn: tape ? w0.length : undefined, suppliedCeilingHeightIn: 96, isAda: false, tapeConfirmed: tape } as never);
    read.splice(0, read.length, ...[d, ...d.adjacentWalls].map((x, i) => ({ id: walls[i]!.id, kind: walls[i]!.kind, label: walls[i]!.label, photoCount: 1, lengthIn: tape && i === 0 ? w0.length : x.estimatedWallLengthIn ?? x.tapeLengthIn, items: x.items.map((it, k) => ({ ...it, id: walls[i]!.id * 100 + k })) })) as never);
  }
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

function randomKitchen(seed: number): W[] {
  let s = (seed * 2654435761) >>> 0 || 1;
  const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const pick = <T,>(list: readonly T[]) => list[Math.floor(r() * list.length)]!;
  const shape = pick(["straight", "l-left", "l-right", "u"]);
  const corner = 36;
  const appliances = [["refrigerator", 36], ["range", 30], ["sink+dw", 0]] as const;
  const ids = shape === "straight" ? ["back"] : shape === "l-left" ? ["back", "left"] : shape === "l-right" ? ["back", "right"] : ["back", "left", "right"];
  const homes = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [name] of appliances) homes.get(pick(ids))!.push(name);
  return ids.map((kind, index) => {
    const atLeft = (kind === "back" && ids.includes("left")) || kind === "right";
    const atRight = (kind === "back" && ids.includes("right")) || kind === "left";
    const items: It[] = [];
    let x = 0;
    if (kind === "back" && atLeft) { items.push(["base_cabinet", "Base 36", 0, corner]); x = corner; }
    else if (atLeft) x = corner;
    const jobs = homes.get(kind)!.slice().sort(() => r() - 0.5);
    // Two matching 18s side by side are read as one B36 on purpose, so none are drawn here.
    const base = () => { let w: number = pick([12, 15, 18, 21, 24, 27, 30, 33] as const); const before = items.filter((item) => item[0] === "base_cabinet").at(-1); if (w === 18 && before && before[2] + before[3] === x && before[3] === 18) w = 21; items.push(["base_cabinet", "Base", x, w]); if (r() < 0.75 || w <= 18) items.push(["wall_cabinet", "Upper", x, w]); x += w; };
    base();
    for (const job of jobs) {
      if (job === "refrigerator") { items.push(["refrigerator", "Fridge", x, 36]); x += 36; }
      else if (job === "range") { items.push(["range", "Range", x, 30], ["hood", "Hood", x, 30]); x += 30; }
      else { items.push(["base_cabinet", "Sink base", x, 36], ["window", "Window", x + 3, 30]); x += 36; items.push(["dishwasher", "DW", x, 24]); x += 24; }
      base();
    }
    if (r() < 0.5) base();
    if (kind === "back" && atRight) { items.push(["base_cabinet", "Base 36", x, corner]); x += corner; }
    else if (atRight) x += corner;
    return { id: index + 1, kind, label: kind, length: x, items };
  });
}


function score(seeds: number, wobble: number) {
  NOISE = wobble;
  js = 12345;
  let kitchens = 0, perfect = 0, right = 0, total = 0;
  const examples: string[] = [];
  for (let seed = 1; seed <= seeds; seed += 1) for (const cam of Object.keys(CAMS)) for (const tape of [true, false]) for (const onePhoto of [false, true]) {
    const result = run(randomKitchen(seed), cam, tape, onePhoto);
    kitchens += 1;
    right += result.ok;
    total += result.total;
    if (result.misses.length === 0 && result.extra === 0) perfect += 1;
    else if (examples.length < 5) examples.push(`seed ${seed}, ${cam}, ${tape ? "taped" : "no tape"}, ${onePhoto ? "one photo" : "photo per wall"}: ${result.misses.join("; ") || `extra ${result.extra}`}`);
  }
  return { kitchens, perfect, share: right / total, examples };
}

describe("random kitchens", () => {
  it("come back 100% right from a clean reading", () => {
    const result = score(250, 0);
    expect(result.examples).toEqual([]);
    expect(result.perfect).toBe(result.kitchens);
  }, 120_000);
  it("stay at least 99.5% right when every box edge is off by up to 0.2% of the photo", () => {
    const result = score(250, 0.002);
    expect(result.share, result.examples.join("\n")).toBeGreaterThan(0.995);
  }, 120_000);
});
