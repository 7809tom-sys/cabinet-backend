import { describe, expect, it } from "vitest";
import { extractPlanBathroomFixtures } from "./multiUnitData";

describe("extractPlanBathroomFixtures", () => {
  it("counts placed Pelican bathroom fixtures and ignores stock furniture", () => {
    const snapshot = {
      roomData: {
        persistedEntities: {
          furniture: [
            { uid: "toilet-1", defId: "pelican-toilet-pl-12005", pelicanCode: "PL-12005", pelicanProductId: 101, pelicanProductName: "PL-12005 Vortex Smart Toilet", pelicanCategory: "Toilets", pelicanSellPrice: 1234.56 },
            { uid: "toilet-2", defId: "pelican-toilet-pl-12005", pelicanCode: "PL-12005", pelicanProductId: 101, pelicanProductName: "PL-12005 Vortex Smart Toilet", pelicanCategory: "Toilets", pelicanSellPrice: 1234.56 },
            { uid: "tub", defId: "pelican-tub-pl-02146-67", pelicanCode: 'PL-02146 67"', pelicanProductId: 202, pelicanProductName: "PL-02146 67-inch Freestanding Soaking Tub", pelicanCategory: "Bathtubs" },
            { uid: "shower-door", defId: "pelican-shower-door-pl-03a42s", pelicanCode: "PL-03A42S", pelicanProductId: 303, pelicanProductName: "PL-03A42S Shower Door", pelicanCategory: "Shower Doors", showerStepId: "door" },
            { uid: "shower-surround", defId: "pelican-shower-surround-pl-603096-marble", pelicanCode: "PL-603096 Marble", pelicanProductId: 404, pelicanProductName: "PL-603096 Marble Surround", pelicanCategory: "Shower Walls", showerStepId: "surround" },
            { uid: "chair", defId: "chair-dining", x: 0, y: 0, rotation: 0 },
            { uid: "zone", defId: "bathroom-zone-tub-60", pelicanCode: "ZONE-1" },
          ],
        },
      },
    };

    const fixtures = extractPlanBathroomFixtures(snapshot);

    expect(fixtures).toEqual([
      {
        kind: "toilet",
        quantity: 2,
        product: {
          id: "101",
          name: "PL-12005 Vortex Smart Toilet",
          code: "PL-12005",
          category: "Toilets",
          subCategory: null,
          size: null,
        },
      },
      {
        kind: "bathtub",
        quantity: 1,
        product: {
          id: "202",
          name: "PL-02146 67-inch Freestanding Soaking Tub",
          code: 'PL-02146 67"',
          category: "Bathtubs",
          subCategory: null,
          size: null,
        },
      },
      {
        kind: "shower-door",
        quantity: 1,
        product: {
          id: "303",
          name: "PL-03A42S Shower Door",
          code: "PL-03A42S",
          category: "Shower Doors",
          subCategory: null,
          size: null,
        },
      },
      {
        kind: "shower-surround",
        quantity: 1,
        product: {
          id: "404",
          name: "PL-603096 Marble Surround",
          code: "PL-603096 Marble",
          category: "Shower Walls",
          subCategory: null,
          size: null,
        },
      },
    ]);
    expect(JSON.stringify(fixtures)).not.toContain("1234.56");
    expect(JSON.stringify(fixtures)).not.toContain("sellPrice");
  });

  it("reads the direct roomData.furniture fallback and uses the code when there is no product id", () => {
    const fixtures = extractPlanBathroomFixtures({
      roomData: {
        furniture: [
          { defId: "pelican-tub-filler-pl-8515-chr", pelicanCode: "PL-8515 CHR", pelicanProductName: "PL-8515 CHR Floor-mounted Tub Filler" },
        ],
      },
    });
    expect(fixtures).toEqual([
      {
        kind: "tub-filler",
        quantity: 1,
        product: {
          id: "PL-8515 CHR",
          name: "PL-8515 CHR Floor-mounted Tub Filler",
          code: "PL-8515 CHR",
          category: null,
          subCategory: null,
          size: null,
        },
      },
    ]);
  });
});
