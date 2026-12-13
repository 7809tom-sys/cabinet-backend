import { describe, expect, it } from "vitest";
import {
  HARDWARE_VALUE_PACK_TEMPLATES,
  hardwareValuePackTemplate,
  hardwareValuePackUnitPriceCents,
  isHardwareKnobProductType,
  isHardwarePullProductType,
  validateHardwareValuePackGroup,
  type HardwareValuePackGroupLine,
} from "./hardwareValuePacks";

function validGroup(): HardwareValuePackGroupLine[] {
  return [
    {
      valuePackId: "pack-1",
      valuePackTemplate: "starter",
      valuePackRole: "knob",
      vendorProductId: 101,
      qty: 10,
      collection: "Brenton",
      finish: "Satin Nickel",
      productType: "Knob",
      regularUnitCents: 560,
    },
    {
      valuePackId: "pack-1",
      valuePackTemplate: "starter",
      valuePackRole: "pull",
      vendorProductId: 102,
      qty: 5,
      collection: "Brenton",
      finish: "Satin Nickel",
      productType: "Pull",
      regularUnitCents: 834,
    },
  ];
}

describe("hardware Value Packs", () => {
  it("defines three fixed recipes with a 10% pack discount", () => {
    expect(HARDWARE_VALUE_PACK_TEMPLATES.map((template) => template.blurb)).toEqual([
      "10 knobs + 5 pulls",
      "25 knobs + 15 pulls",
      "6 knobs + 4 pulls",
    ]);
    expect(HARDWARE_VALUE_PACK_TEMPLATES.every((template) => template.discountBps === 1000)).toBe(true);
    expect(hardwareValuePackTemplate("starter")?.name).toBe("Starter Value Pack");
    expect(hardwareValuePackTemplate("bogus")).toBeNull();
  });

  it("classifies the Hardware Resources knob and pull families", () => {
    expect(isHardwareKnobProductType("Knob")).toBe(true);
    expect(isHardwareKnobProductType("T-knob")).toBe(true);
    expect(isHardwareKnobProductType("Pull")).toBe(false);
    expect(isHardwarePullProductType("Bar pull")).toBe(true);
    expect(isHardwarePullProductType("Cup pull")).toBe(true);
    expect(isHardwarePullProductType("Appliance handle")).toBe(false);
  });

  it("rounds the discount once per unit so line totals stay exact", () => {
    expect(hardwareValuePackUnitPriceCents(560, 1000)).toBe(504);
    expect(hardwareValuePackUnitPriceCents(834, 1000)).toBe(751);
    expect(hardwareValuePackUnitPriceCents(0, 1000)).toBeNull();
    expect(hardwareValuePackUnitPriceCents(560, 0)).toBe(560);
  });

  it("accepts one knob and one pull in the same collection and finish", () => {
    expect(validateHardwareValuePackGroup(validGroup())).toMatchObject({
      ok: true,
      template: { id: "starter", knobQty: 10, pullQty: 5 },
    });
  });

  it("rejects quantities that do not match the recipe", () => {
    const lines = validGroup();
    lines[0] = { ...lines[0]!, qty: 9 };
    expect(validateHardwareValuePackGroup(lines)).toEqual({
      ok: false,
      reason: "This Value Pack needs 10 knobs and 5 pulls.",
    });
  });

  it("rejects a mixed finish or a mismatched role", () => {
    const mixed = validGroup();
    mixed[1] = { ...mixed[1]!, finish: "Matte Black" };
    expect(validateHardwareValuePackGroup(mixed).ok).toBe(false);

    const wrongRole = validGroup();
    wrongRole[1] = { ...wrongRole[1]!, productType: "Knob" };
    expect(validateHardwareValuePackGroup(wrongRole).ok).toBe(false);
  });
});
