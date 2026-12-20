import { describe, expect, it } from "vitest";
import { createCabinetResolver } from "../scripts/lib/cabinetResolver.mjs";
import {
  buildMultiUnitBuildListCsv,
  bathroomFixtureKindLabel,
  canUseMultiUnitBuilder,
  canReleaseToProduction,
  computeMultiUnitRollup,
  defaultMultiUnitRoomsFor,
  mergeMultiUnitBathroomFixtures,
  multiUnitFinishMappingKey,
  type MultiUnitRollupInput,
  type MultiUnitProjectFinish,
} from "./multiUnitBuilder";

const finish: MultiUnitProjectFinish = {
  finishType: "paint",
  finishCode: "SW7006",
  finishName: "Extra White",
  finishHex: "#eeefea",
  doorStyleId: 11,
  doorStyleName: "Shaker",
};

const resolver = createCabinetResolver({
  cabinets: [
    { id: 1, masterCode: "W-1530", description: "Wall 15x30", category: "Wall" },
    { id: 2, masterCode: "B-24", description: "Base 24", category: "Base" },
  ],
  masterAliases: [{ aliasCode: "W-15-30", masterCode: "W-1530" }],
});

const baseInput = (overrides: Partial<MultiUnitRollupInput> = {}): MultiUnitRollupInput => ({
  project: {
    totalUnitCount: 100,
    finish,
    assembly: "flat_packed",
    countertopProduct: { id: "qt-1", name: "Calacatta Gold" },
  },
  plans: [
    {
      id: 1,
      name: "Plan A",
      roomType: "Kitchen",
      unitCount: 70,
      items: [
        { masterCode: "W-1530", description: "Wall 15x30", quantity: 4 },
        { masterCode: "W-15-30", description: "Wall 15x30", quantity: 2 },
        { masterCode: "B-24", description: "Base 24", quantity: 4 },
      ],
      takeoff: { countertopSqFt: 40, countertopSlabs: 1, backsplashSqFt: 12, sinkCount: 1, faucetCount: 1, flooringSqFt: 100, hardwareKnobs: 4, hardwarePulls: 2 },
    },
    {
      id: 2,
      name: "Plan B",
      roomType: "Bathroom",
      unitCount: 30,
      items: [{ masterCode: "B24", description: "Base 24", quantity: 2 }],
      takeoff: { countertopSqFt: 10, countertopSlabs: 1, flooringSqFt: 40, sinkCount: 1 },
      bathroomFixtures: [
        {
          product: { id: "fixture-toilet", name: "PL-12005 Vortex Smart Toilet", code: "PL-12005", category: "Toilets" },
          kind: "toilet",
          quantity: 2,
        },
        {
          product: { id: "fixture-tub", name: "PL-02146 67-inch Freestanding Soaking Tub", code: 'PL-02146 67"' },
          kind: "bathtub",
          quantity: 1,
        },
      ],
    },
  ],
  resolveCode: resolver.resolveCode,
  ...overrides,
});

describe("cabinetResolver", () => {
  it("treats W-1530 and W-15-30 as one master cabinet", () => {
    expect(resolver.resolveCode("W-1530")).toBe("W-1530");
    expect(resolver.resolveCode("W-15-30")).toBe("W-1530");
    expect(resolver.resolveCode("w 1530")).toBe("W-1530");
  });

  it("keeps a real dimension difference apart", () => {
    expect(resolver.resolveCode("W-1530")).not.toBe(resolver.resolveCode("W-1230"));
  });
});

describe("rollout gate", () => {
  it("allows only the admin role while the rollout switch is on", () => {
    expect(canUseMultiUnitBuilder("admin")).toBe(true);
    expect(canUseMultiUnitBuilder("user")).toBe(false);
    expect(canUseMultiUnitBuilder("designer")).toBe(false);
    expect(canUseMultiUnitBuilder(null)).toBe(false);
  });
});

describe("default room templates", () => {
  it("starts a bathroom builder plan with the existing Bathroom Designer rooms", () => {
    expect(defaultMultiUnitRoomsFor("bathroom_builder")).toEqual([
      { name: "Bathroom", roomType: "Bathroom" },
      { name: "Vanity", roomType: "Vanity" },
    ]);
  });

  it("keeps the apartment and hotel room templates unchanged", () => {
    expect(defaultMultiUnitRoomsFor("apartment").map((room) => room.roomType)).toEqual(["Kitchen", "Bathroom", "Laundry", "Closets"]);
    expect(defaultMultiUnitRoomsFor("hotel").map((room) => room.roomType)).toEqual(["Bathroom", "Vanity", "Closets", "Room furniture"]);
  });
});

describe("bathroom fixture helpers", () => {
  it("groups fixture products and keeps zero quantities out", () => {
    const merged = mergeMultiUnitBathroomFixtures([
      { product: { id: "toilet-1", name: "Toilet A", code: "PL-A" }, kind: "toilet", quantity: 1 },
      { product: { id: "toilet-1", name: "Toilet A", code: "PL-A" }, kind: "toilet", quantity: 2 },
      { product: { id: "tub-1", name: "Tub A", code: "PL-T" }, kind: "bathtub", quantity: 0 },
    ]);
    expect(merged).toEqual([
      { product: { id: "toilet-1", name: "Toilet A", code: "PL-A", category: null, subCategory: null, size: null }, kind: "toilet", quantity: 3 },
    ]);
  });

  it("labels the fixture types placed by the Bathroom Designer", () => {
    expect(bathroomFixtureKindLabel("toilet")).toBe("Toilet");
    expect(bathroomFixtureKindLabel("shower-surround")).toBe("Shower surround");
    expect(bathroomFixtureKindLabel("unexpected")).toBe("Bathroom fixture");
  });
});

describe("computeMultiUnitRollup", () => {
  it("returns one line per master code and multiplies plan quantities by unit count", () => {
    const rollup = computeMultiUnitRollup(baseInput());
    expect(rollup.cabinetTotals.find((line) => line.codeKey === "W1530")?.quantity).toBe(6 * 70);
    expect(rollup.cabinetTotals.find((line) => line.codeKey === "B24")?.quantity).toBe(4 * 70 + 2 * 30);
    expect(rollup.totalCabinets).toBe(420 + 340);
    expect(rollup.issues).toEqual([]);
  });

  it("splits cabinet, slab and countertop totals across a batch with the remainder on the project finish", () => {
    const rollup = computeMultiUnitRollup(baseInput({
      batches: [{
        id: 7,
        name: "Accent finish",
        finishColorCode: "SW6258",
        finishName: "Tricorn Black",
        doorStyleId: 12,
        doorStyleName: "Slim Shaker",
        countertopProduct: { id: "qt-2", name: "Nero Marquina" },
        allocations: [{ floorPlanId: 1, units: 50 }],
      }],
    }));
    const accent = rollup.batches.find((batch) => batch.id === 7)!;
    const main = rollup.batches.find((batch) => batch.isDefault)!;
    expect(accent.totalUnits).toBe(50);
    expect(main.totalUnits).toBe(50);
    expect(accent.finishName).toBe("Tricorn Black");
    expect(main.finishName).toBe("Extra White");
    expect(accent.lines.find((line) => line.codeKey === "W1530")?.quantity).toBe(6 * 50);
    expect(rollup.totalCabinets).toBe(420 + 340);
    expect(rollup.totalCountertopSlabs).toBe(1 * 70 + 1 * 30);
    expect(rollup.countertopTotals).toHaveLength(2);
  });

  it("rejects over-allocation without double counting", () => {
    const rollup = computeMultiUnitRollup(baseInput({
      batches: [{
        id: 8,
        name: "Too many",
        allocations: [{ floorPlanId: 1, units: 90 }],
      }],
    }));
    expect(rollup.issues.some((issue) => /only 70 remain/i.test(issue))).toBe(true);
    expect(rollup.totalCabinets).toBe(420 + 340);
  });

  it("uses 700 flat-packed cabinets per container and calls it an estimate", () => {
    const rollup = computeMultiUnitRollup(baseInput());
    expect(rollup.container.cabinetsPerContainer).toBe(700);
    expect(rollup.container.containers).toBe(2);
    expect(rollup.container.isEstimate).toBe(true);
    expect(rollup.container.note).toMatch(/estimate only/i);
    expect(rollup.container.meetsMinimum).toBe(true);
  });

  it("does not guess an assembled-cabinet container count", () => {
    const rollup = computeMultiUnitRollup(baseInput({
      project: { totalUnitCount: 100, finish, assembly: "assembled" },
    }));
    expect(rollup.container.basis).toBe("unset");
    expect(rollup.container.containers).toBeNull();
    expect(rollup.container.meetsMinimum).toBe(false);
  });

  it("flags an order that does not meet a container load but still shows the estimate", () => {
    const input = baseInput();
    input.plans[0].items = input.plans[0].items.map((item) =>
      item.masterCode === "B-24" ? { ...item, quantity: 3 } : item);
    const rollup = computeMultiUnitRollup(input);
    expect(rollup.totalCabinets).toBe(690);
    expect(rollup.container.containers).toBe(1);
    expect(rollup.container.meetsMinimum).toBe(false);
    expect(rollup.issues.some((issue) => /container minimum/i.test(issue))).toBe(true);
  });

  it("accepts a batch that assigns every unit and leaves the project finish batch empty", () => {
    const rollup = computeMultiUnitRollup(baseInput({
      batches: [{
        id: 9,
        name: "Everything",
        finishColorCode: "SW6258",
        finishName: "Tricorn Black",
        allocations: [{ floorPlanId: 1, units: 70 }, { floorPlanId: 2, units: 30 }],
      }],
    }));
    expect(rollup.batches.find((batch) => batch.isDefault)?.totalUnits).toBe(0);
    expect(rollup.issues).toEqual([]);
    expect(rollup.totalCabinets).toBe(760);
  });

  it("rolls up Pelican and hardware quantities from floor plans", () => {
    const rollup = computeMultiUnitRollup(baseInput());
    expect(rollup.backsplashSqFt).toBe(12 * 70);
    expect(rollup.flooringSqFt).toBe(100 * 70 + 40 * 30);
    expect(rollup.sinkCount).toBe(100);
    expect(rollup.faucetCount).toBe(70);
    expect(rollup.hardwareKnobs).toBe(280);
    expect(rollup.hardwarePulls).toBe(140);
  });

  it("rolls up bathroom fixtures by product and unit count", () => {
    const rollup = computeMultiUnitRollup(baseInput());
    expect(rollup.bathroomFixtureCount).toBe(2 * 30 + 1 * 30);
    expect(rollup.bathroomFixtures).toEqual([
      expect.objectContaining({ kind: "toilet", quantity: 60 }),
      expect.objectContaining({ kind: "bathtub", quantity: 30 }),
    ]);
    expect(rollup.plans[1].bathroomFixtureCount).toBe(3);
  });

  it("splits bathroom fixtures across batches by allocated units", () => {
    const rollup = computeMultiUnitRollup(baseInput({
      batches: [{
        id: 8,
        name: "Bath upgrade",
        allocations: [{ floorPlanId: 2, units: 10 }],
      }],
    }));
    const accent = rollup.batches.find((batch) => batch.id === 8)!;
    const main = rollup.batches.find((batch) => batch.isDefault)!;
    expect(accent.bathroomFixtureCount).toBe(30);
    expect(accent.bathroomFixtures.find((fixture) => fixture.kind === "toilet")?.quantity).toBe(20);
    expect(main.bathroomFixtureCount).toBe(60);
    expect(rollup.bathroomFixtureCount).toBe(90);
  });
});

describe("sample release gate", () => {
  it("cannot release before the sample is approved", () => {
    expect(canReleaseToProduction("sample_shipped", "shipped")).toBe(false);
    expect(canReleaseToProduction("sample_approved", "rejected")).toBe(false);
    expect(canReleaseToProduction("sample_approved", "approved")).toBe(true);
  });
});

describe("buildMultiUnitBuildListCsv", () => {
  it("uses the factory SKU and factory finish when mapped, and keeps standards beside them", () => {
    const rollup = computeMultiUnitRollup(baseInput());
    const csv = buildMultiUnitBuildListCsv(rollup, {
      projectName: "Oak Ridge",
      factory: {
        name: "Milestone",
        skuByCodeKey: { W1530: "ML-W1530", B24: "ML-B24" },
        finishByKey: { [multiUnitFinishMappingKey("paint", "SW7006", 11)]: "Milestone White Paint" },
        doorStyleByKey: { "11": "MS Shaker" },
      },
    });
    expect(csv).toContain("Factory SKU");
    expect(csv).toContain("ML-W1530");
    expect(csv).toContain("Milestone White Paint");
    expect(csv).toContain("SW7006");
    expect(csv).not.toMatch(/\bprice\b/i);
  });
});
