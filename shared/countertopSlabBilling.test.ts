import { describe, expect, it } from "vitest";
import {
  CORIAN_SHEET_SQ_FT,
  buildCountertopSlabInvoiceLine,
  countertopShippingOnFile,
  countertopSlabLayoutFromRoomData,
  countertopSlabSize,
  fitPiecesOnSlabs,
  MIN_SEAM_PART_IN,
  slabsNeeded,
} from "./countertopSlabBilling";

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

  it("cuts seams straight across the length only: parts keep the piece depth and are at least 12 in long", () => {
    const fit = fitPiecesOnSlabs(tom.pieces, { lengthIn: 138, widthIn: 79 }, "seams");
    expect(fit.slabCount).toBe(1);
    expect(fit.parts.map((p) => [p.lengthIn, p.depthIn])).toEqual([[36, 50], [79, 50], [30, 35.5], [88, 35.5]]);
    expect(fit.parts.every((p) => p.lengthIn >= MIN_SEAM_PART_IN)).toBe(true);
    expect(fitPiecesOnSlabs(tom.pieces, { lengthIn: 126, widthIn: 63 }, "seams")).toMatchObject({ slabCount: 2, seamsCut: false });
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
