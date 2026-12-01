import { describe, expect, it } from "vitest";
import {
  CORIAN_SHEET_SQ_FT,
  buildCountertopSlabInvoiceLine,
  countertopShippingOnFile,
  countertopSlabLayoutFromRoomData,
  countertopSlabSize,
  fitPiecesOnSlabs,
  MIN_SEAM_PART_IN,
  pieceSlabFitNote,
  slabsNeeded,
} from "./countertopSlabBilling";

const box = (x: number, y: number, l: number, d: number) => [{ x, y }, { x: x + l, y }, { x: x + l, y: y + d }, { x, y: y + d }];

describe("countertop slab billing", () => {
  it("uses the 30 x 144 in Corian sheet (30 sq ft) and rounds up to whole slabs", () => {
    expect(CORIAN_SHEET_SQ_FT).toBe(30);
    expect(slabsNeeded(32.5)).toBe(2);
    expect(slabsNeeded("32.50")).toBe(2);
    expect(slabsNeeded(30)).toBe(1);
    expect(slabsNeeded(30.01)).toBe(2);
    expect(slabsNeeded(0)).toBeNull();
    expect(slabsNeeded(null)).toBeNull();
    expect(slabsNeeded("abc")).toBeNull();
  });

  it("builds the Corian line with slab count, sq ft needed and price per slab", () => {
    const result = buildCountertopSlabInvoiceLine({ squareFeet: "32.50", material: "Corian", quotedPrice: "450.00" });
    expect(result).toMatchObject({ ok: true, slabs: 2, total: 900, pricePerSlab: 450 });
    if (!result.ok) throw new Error("expected a line");
    expect(result.line).toEqual({
      description: "Corian countertop, 2 slabs, 32.5 sq ft needed, at $450.00 per slab = $900.00",
      amount: 900,
      kind: "charge",
    });
  });

  it("bills a blank material as Corian", () => {
    const result = buildCountertopSlabInvoiceLine({ squareFeet: 20, material: null, quotedPrice: 500 });
    expect(result.ok && result.line.description).toBe("Corian countertop, 1 slab, 20 sq ft needed, at $500.00 per slab = $500.00");
  });

  it("does not block quartz or granite but flags the unconfirmed slab size", () => {
    expect(countertopSlabSize("White Quartz")).toMatchObject({ slabSqFt: 30, confirmed: false, warning: "slab size not confirmed for White Quartz" });
    const result = buildCountertopSlabInvoiceLine({ squareFeet: 45, material: "Granite", quotedPrice: 600 });
    expect(result.ok && result.line.description).toBe(
      "Granite countertop, 2 slabs, 45 sq ft needed, at $600.00 per slab = $1,200.00 (slab size not confirmed for Granite)",
    );
  });

  it("can treat quotedPrice as the whole-job total with the flag flipped", () => {
    const result = buildCountertopSlabInvoiceLine({ squareFeet: 32.5, material: "Corian", quotedPrice: 900 }, false);
    expect(result.ok && result.line).toEqual({
      description: "Corian countertop, 2 slabs, 32.5 sq ft needed, at $450.00 per slab = $900.00",
      amount: 900,
      kind: "charge",
    });
  });

  it("returns no line, with a clear message, for missing or zero sq ft or price", () => {
    expect(buildCountertopSlabInvoiceLine({ squareFeet: 0, quotedPrice: 450 })).toMatchObject({ ok: false, reason: "missing_area" });
    expect(buildCountertopSlabInvoiceLine({ squareFeet: null, quotedPrice: 450 })).toMatchObject({ ok: false, reason: "missing_area" });
    expect(buildCountertopSlabInvoiceLine({ squareFeet: 32.5, quotedPrice: null })).toMatchObject({ ok: false, reason: "missing_price" });
  });

  it("requires a real shipping address before billing", () => {
    expect(countertopShippingOnFile({ dealShippingAddress: null, order: null })).toBe(false);
    expect(countertopShippingOnFile({ dealShippingAddress: "  " })).toBe(false);
    expect(countertopShippingOnFile({ order: { zip: "32801" } })).toBe(false);
    expect(countertopShippingOnFile({ dealShippingAddress: "12 Oak St, Orlando, FL 32801" })).toBe(true);
    expect(countertopShippingOnFile({ order: { shippingAddressLine1: "12 Oak St", shippingCity: "Orlando", shippingState: "FL", zip: "32801" } })).toBe(true);
  });
});

describe("per-piece slab billing (Tom, Nov 30 2026)", () => {
  const tom = { pieces: [{ lengthIn: 115, depthIn: 50 }, { lengthIn: 118, depthIn: 35.5 }], slabSize: '126" x 63"' };

  it("counts slabs by fitting pieces, not sq ft, when a layout is given", () => {
    expect(slabsNeeded(46.7)).toBe(2); // sq ft / 30 fallback
    expect(slabsNeeded(46.7, 55.125)).toBe(1); // what the cart used to say
    expect(slabsNeeded(46.7, 55.125, { ...tom, seamMode: "no-seams" })).toBe(2);
    expect(slabsNeeded(46.7, 55.125, { ...tom, slabSize: '138" x 79"', seamMode: "no-seams" })).toBe(2);
    expect(slabsNeeded(46.7, 55.125, { ...tom, slabSize: '138" x 79"', seamMode: "seams" })).toBe(1);
  });

  it("cuts a plain rectangle piece straight across its length only: parts keep its depth and are at least 12 in long", () => {
    const fit = fitPiecesOnSlabs(tom.pieces, { lengthIn: 138, widthIn: 79 }, "seams");
    expect(fit.slabCount).toBe(1);
    for (const part of fit.parts) {
      const piece = part.pieceId === "piece-1" ? 50 : 35.5;
      expect([part.lengthIn, part.depthIn]).toContain(piece);
      expect(Math.min(part.lengthIn, part.depthIn)).toBeGreaterThanOrEqual(MIN_SEAM_PART_IN);
    }
    expect(fitPiecesOnSlabs(tom.pieces, { lengthIn: 126, widthIn: 63 }, "seams")).toMatchObject({ slabCount: 2, seamsCut: false });
  });

  it("fits real outlines: an L piece takes a straight piece in its empty corner, and nothing overlaps", () => {
    const rect = (x: number, y: number, w: number, d: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + d }, { x, y: y + d }];
    const pieces = [
      { id: "l", label: "L", lengthIn: 76, depthIn: 56, runs: [{ id: "a", outline: rect(0, 0, 56, 25) }, { id: "b", outline: rect(0, 25, 25, 51) }] },
      { id: "s", label: "Sink run", lengthIn: 83.5, depthIn: 25, runs: [{ id: "c", outline: rect(150, 0, 83.5, 25) }] },
    ];
    const fit = fitPiecesOnSlabs(pieces, { lengthIn: 126, widthIn: 63 }, "no-seams");
    expect(fit.slabCount).toBe(1);
    expect(fit.parts.map((p) => p.shape)).toEqual(["L", "straight"]);
    // As boxes (76 x 56 and 83.5 x 25) they would need 2 slabs.
    expect(fitPiecesOnSlabs(pieces.map(({ runs: _runs, ...box }) => box), { lengthIn: 126, widthIn: 63 }, "no-seams").slabCount).toBe(2);
  });

  it("keeps a seam 4 in clear of the sink when a sink-center seam saves no slab", () => {
    const piece = { id: "run", label: "Run", lengthIn: 150, depthIn: 25.5, runs: [{ id: "r", outline: [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 150, y: 25.5 }, { x: 0, y: 25.5 }] }], sinks: [{ label: "Sink", outline: [{ x: 58.5, y: 1.5 }, { x: 91.5, y: 1.5 }, { x: 91.5, y: 23.5 }, { x: 58.5, y: 23.5 }] }] };
    const fit = fitPiecesOnSlabs([piece], { lengthIn: 126, widthIn: 63 }, "no-seams");
    expect(fit.sinksChecked).toBe(1);
    // A cut at 75 (sink center) would also use 1 slab, so it is not used.
    expect(fit.slabCount).toBe(1);
    expect(fit.sinkCenterCuts).toBe(0);
    expect(fit.cutLines).toHaveLength(1);
    const x = fit.cutLines[0]!.from.x;
    expect(x <= 54.5 + 1e-6 || x >= 95.5 - 1e-6).toBe(true);
    expect(fitPiecesOnSlabs([piece], { lengthIn: 126, widthIn: 63 }, "seams").sinkCenterCuts).toBe(0);
    // The layout (with outlines and sinks) round-trips through the quote's roomData.
    const layout = countertopSlabLayoutFromRoomData({ quoteFabrication: { slabLayout: { pieces: [piece], slabSize: '126" x 63"', seamMode: "no-seams" } } });
    expect(layout?.pieces[0]?.sinks).toHaveLength(1);
    expect(slabsNeeded(26.6, 55.125, layout)).toBe(1);
  });

  it("cuts through the sink center only when that saves a slab", () => {
    // 194 in run with the sink centered at 94 in, plus a 60 in run, on 126 x 63.
    // Clear of the sink (cut at or under 73.5, or at or over 114.5) every split needs 2 slabs;
    // one cut on the sink's center line (94 / 100) packs everything on 1 slab.
    const run = { id: "run", label: "Sink run", lengthIn: 194, depthIn: 25.5, runs: [{ id: "r", outline: box(0, 0, 194, 25.5) }], sinks: [{ label: "Sink", outline: box(77.5, 1.5, 33, 22) }] };
    const other = { id: "o", label: "Range run", lengthIn: 60, depthIn: 25.5, runs: [{ id: "o", outline: box(0, 100, 60, 25.5) }] };
    for (const mode of ["no-seams", "seams"] as const) {
      const fit = fitPiecesOnSlabs([run, other], { lengthIn: 126, widthIn: 63 }, mode);
      expect(fit.slabCount).toBe(1);
      expect(fit.sinkCenterCuts).toBe(1);
      expect(fit.cutLines.map((l) => l.from.x)).toEqual([94]);
    }
    // The same cut is not allowed when it saves nothing: with the sink kept fully
    // clear the count is 2, so the center line is the only reason it is 1.
    const { sinks, ...plain } = run;
    const clear = fitPiecesOnSlabs([{ ...plain, dishwashers: sinks }, other], { lengthIn: 126, widthIn: 63 }, "no-seams");
    expect(clear.slabCount).toBe(2);
    // On a Super Jumbo nothing needs cutting through the sink.
    const jumbo = fitPiecesOnSlabs([run, other], { lengthIn: 138, widthIn: 79 }, "no-seams");
    expect(jumbo.sinkCenterCuts).toBe(0);
    for (const l of jumbo.cutLines) expect(l.from.x <= 73.5 + 1e-6 || l.from.x >= 114.5 - 1e-6).toBe(true);
  });

  it("islands: no seam when one slab holds it, else one seam centered on its length (Tom, 6:44 PM ET)", () => {
    const island = (len: number, extra: Record<string, unknown> = {}) => ({ id: "isl", label: "Island", lengthIn: len, depthIn: 42, island: true, runs: [{ id: "i", outline: box(0, 0, len, 42) }], ...extra });
    for (const mode of ["no-seams", "seams"] as const) {
      const fits = fitPiecesOnSlabs([island(96)], { lengthIn: 126, widthIn: 63 }, mode);
      expect(fits.cutLines).toHaveLength(0);
      expect(fits.slabCount).toBe(1);
      // 150 in: one seam at 75, never an off-center "cheaper" spot.
      const long = fitPiecesOnSlabs([island(150)], { lengthIn: 126, widthIn: 63 }, mode);
      expect(long.cutLines.map((l) => l.from.x)).toEqual([75]);
      expect(long.flagged).toEqual([]);
      expect(long.slabCount).toBe(2);
    }
    // A sink 4 in or more off the center: fine. A cooktop over the center: kept, flagged.
    expect(fitPiecesOnSlabs([island(150, { sinks: [{ label: "Sink", outline: box(30, 10, 33, 22) }] })], { lengthIn: 126, widthIn: 63 }, "no-seams").flagged).toEqual([]);
    const cooktop = fitPiecesOnSlabs([island(150, { cooktops: [{ label: "Cooktop", outline: box(60, 10, 30, 21) }] })], { lengthIn: 126, widthIn: 63 }, "no-seams");
    expect(cooktop.cutLines.map((l) => l.from.x)).toEqual([75]);
    expect(cooktop.flagged).toHaveLength(1);
    expect(cooktop.flagged[0]!.note).toMatch(/cooktop/);
    expect(pieceSlabFitNote(cooktop, { lengthIn: 126, widthIn: 63 })).toMatch(/Check: Island: Island seam centered at 75 in/);
    // A sink near the center but off its center line is flagged too.
    expect(fitPiecesOnSlabs([island(150, { sinks: [{ label: "Sink", outline: box(50, 10, 33, 22) }] })], { lengthIn: 126, widthIn: 63 }, "no-seams").flagged[0]?.note).toMatch(/sink/);
    // The island flag survives the quote round trip.
    const layout = countertopSlabLayoutFromRoomData({ quoteFabrication: { slabLayout: { pieces: [island(150)], slabSize: '126" x 63"', seamMode: "no-seams" } } });
    expect(layout?.pieces[0]?.island).toBe(true);
  });

  it("never puts a seam over a dishwasher (1 in clear)", () => {
    const run = { id: "run", label: "Run", lengthIn: 150, depthIn: 25.5, runs: [{ id: "r", outline: [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 150, y: 25.5 }, { x: 0, y: 25.5 }] }] };
    const dw = { label: "DW24", outline: [{ x: 63, y: 0 }, { x: 87, y: 0 }, { x: 87, y: 24 }, { x: 63, y: 24 }] };
    for (const slab of [{ lengthIn: 126, widthIn: 63 }, { lengthIn: 80, widthIn: 63 }]) {
      for (const mode of ["no-seams", "seams"] as const) {
        const fit = fitPiecesOnSlabs([{ ...run, dishwashers: [dw] }], slab, mode);
        expect(fit.dishwashersChecked).toBe(1);
        expect(fit.cutLines.length).toBeGreaterThan(0);
        for (const l of fit.cutLines) expect(l.from.x <= 62 + 1e-6 || l.from.x >= 88 - 1e-6).toBe(true);
      }
    }
    // On the 80 in slab the dishwasher forces 2 cuts (no single cut off it leaves parts of 80 or less).
    expect(fitPiecesOnSlabs([{ ...run, dishwashers: [dw] }], { lengthIn: 80, widthIn: 63 }, "no-seams").cutLines).toHaveLength(2);
    const layout = countertopSlabLayoutFromRoomData({ quoteFabrication: { slabLayout: { pieces: [{ ...run, dishwashers: [dw] }], slabSize: '126" x 63"', seamMode: "no-seams" } } });
    expect(layout?.pieces[0]?.dishwashers).toHaveLength(1);
  });

  it("never places a part bigger than the slab both ways: it is flagged instead", () => {
    const fit = fitPiecesOnSlabs([{ id: "big", label: "Big", lengthIn: 130, depthIn: 130 }, { lengthIn: 60, depthIn: 25 }], { lengthIn: 126, widthIn: 63 }, "seams");
    expect(fit.unplaced).toEqual(["Big"]);
    expect(fit.slabs.flat().map((p) => p.partId)).toEqual(["piece-2"]);
    expect(fit.slabCount).toBe(1);
  });

  it("builds the invoice line from the layout in the quote's roomData", () => {
    const roomData = { quoteFabrication: { slabLayout: { ...tom, seamMode: "no-seams" } } };
    const result = buildCountertopSlabInvoiceLine({ squareFeet: 46.7, material: "Grey Mist Quartz", quotedPrice: 1368, roomData });
    expect(result).toMatchObject({ ok: true, slabs: 2, total: 2736 });
    expect(result.ok && result.line.description).toBe(
      "Grey Mist Quartz countertop, 2 slabs (No seams: 2 pieces (115×50, 118×35.5) on 126×63 slabs = 2 slabs), 46.7 sq ft, at $1,368.00 per slab = $2,736.00",
    );
    // An explicit layout wins; a JSON string roomData is read too.
    expect(buildCountertopSlabInvoiceLine({ squareFeet: 46.7, quotedPrice: 1368, roomData: JSON.stringify(roomData), slabLayout: { ...tom, slabSize: '138" x 79"', seamMode: "seams" } })).toMatchObject({ ok: true, slabs: 1 });
    expect(countertopSlabLayoutFromRoomData(JSON.stringify(roomData))).toMatchObject({ seamMode: "no-seams", slabSize: { lengthIn: 126, widthIn: 63 } });
  });

  it("falls back to sq ft / 30 when the layout is missing or unusable", () => {
    expect(countertopSlabLayoutFromRoomData({ quoteFabrication: { slabLayout: { pieces: [], slabSize: '126" x 63"' } } })).toBeNull();
    expect(countertopSlabLayoutFromRoomData({ quoteFabrication: { slabLayout: { pieces: tom.pieces, slabSize: "3cm" } } })).toBeNull();
    const result = buildCountertopSlabInvoiceLine({ squareFeet: "32.50", material: "Corian", quotedPrice: "450.00", roomData: { width: 1 } });
    expect(result.ok && result.line.description).toBe("Corian countertop, 2 slabs, 32.5 sq ft needed, at $450.00 per slab = $900.00");
  });
});
