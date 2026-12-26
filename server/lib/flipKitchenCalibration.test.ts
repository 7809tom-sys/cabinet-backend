import { describe, expect, it } from "vitest";
import {
  FLIP_STANDARD_DOUBLE_DOOR_UPPER_WIDTHS_IN,
  snapFlipCabinetWidth,
  summarizeFlipWallRun,
} from "../../shared/flipLayout";
import {
  calibrateFlipKitchenDetection,
  chooseFlipRangeStackWidth,
  evaluateFlipSwitchPlateFiducial,
} from "./flipKitchenCalibration";
import type { FlipPreparedFront, FlipPreparedItem } from "./flipWallDetection";

function front(
  overrides: Partial<FlipPreparedFront> & Pick<FlipPreparedFront, "kind" | "label">,
): FlipPreparedFront {
  return {
    uid: overrides.uid ?? `${overrides.label}-uid`,
    kind: overrides.kind,
    label: overrides.label,
    widthIn: overrides.widthIn ?? 15,
    heightIn: overrides.heightIn ?? 30,
    aiWidthIn: overrides.aiWidthIn ?? overrides.widthIn ?? 15,
    aiHeightIn: overrides.aiHeightIn ?? overrides.heightIn ?? 30,
    confidence: overrides.confidence ?? 0.9,
    source: "ai",
    needsInput: false,
    needsInputReason: null,
    tapeConfirmed: false,
  };
}

function item(
  overrides: Partial<FlipPreparedItem> &
    Pick<FlipPreparedItem, "kind" | "label" | "leftIn" | "widthIn">,
): FlipPreparedItem {
  const heightIn = overrides.heightIn ?? (overrides.kind === "wall_cabinet" || overrides.kind === "microwave" ? 30 : 34.5);
  const bottomIn =
    overrides.bottomIn ??
    (overrides.kind === "wall_cabinet" || overrides.kind === "microwave" || overrides.kind === "wall_filler"
      ? 54
      : 0);
  return {
    kind: overrides.kind,
    label: overrides.label,
    leftIn: overrides.leftIn,
    widthIn: overrides.widthIn,
    heightIn,
    bottomIn,
    aiLeftIn: overrides.aiLeftIn ?? overrides.leftIn,
    aiWidthIn: overrides.aiWidthIn ?? overrides.widthIn,
    aiHeightIn: overrides.aiHeightIn ?? heightIn,
    aiBottomIn: overrides.aiBottomIn ?? bottomIn,
    confidence: overrides.confidence ?? 0.9,
    needsInput: overrides.needsInput ?? false,
    needsInputReason: overrides.needsInputReason ?? null,
    tapeConfirmed: overrides.tapeConfirmed ?? false,
    source: overrides.source ?? "ai",
    fronts: overrides.fronts ?? [],
    notes: overrides.notes ?? null,
    bbox: overrides.bbox ?? [0.1, 0.1, 0.2, 0.2],
  };
}

function byLabel(items: FlipPreparedItem[], label: string): FlipPreparedItem {
  const found = items.find((entry) => entry.label === label);
  if (!found) throw new Error(`Missing item ${label}`);
  return found;
}

describe("Flip kitchen calibration helpers", () => {
  it("snaps cabinet boxes toward 3-inch widths and leaves a 30.25 estimate at 30", () => {
    expect(snapFlipCabinetWidth(30.25)).toBe(30);
    expect(snapFlipCabinetWidth(14.6)).toBe(15);
    expect(snapFlipCabinetWidth(5.375)).toBe(5.375);
  });

  it("defaults a stretched 30 in range to 30 and uses the upper stack as the ruler", () => {
    expect(chooseFlipRangeStackWidth(35, null, null)).toBe(30);
    expect(chooseFlipRangeStackWidth(35.875, 27.875, 26.5)).toBe(30);
    expect(chooseFlipRangeStackWidth(41.5, 35.5, 36)).toBe(36);
  });

  it("accepts a standard single-gang plate and rejects an oversized plate", () => {
    expect(
      evaluateFlipSwitchPlateFiducial({
        kind: "outlet_plate",
        widthIn: 2.9,
        heightIn: 4.7,
        confidence: 0.9,
      }).usable,
    ).toBe(true);
    expect(
      evaluateFlipSwitchPlateFiducial({
        kind: "outlet_plate",
        widthIn: 6.2,
        heightIn: 6.4,
        confidence: 0.95,
      }).usable,
    ).toBe(false);
  });
});

describe("Project 30004 144 in 1-wall benchmark", () => {
  const drifted = [
    item({ kind: "range", label: "RANGE-30", leftIn: 0, widthIn: 35 }),
    item({
      kind: "microwave",
      label: "OTR-30",
      leftIn: 0.4,
      widthIn: 31.5,
      heightIn: 16,
      bottomIn: 54,
    }),
    item({
      kind: "base_cabinet",
      label: "SB36",
      leftIn: 35,
      widthIn: 40,
      fronts: [front({ kind: "door", label: "Left door", widthIn: 20 }), front({ kind: "door", label: "Right door", widthIn: 20 })],
    }),
    item({ kind: "sink", label: "Sink", leftIn: 40, widthIn: 30, heightIn: 8, bottomIn: 34.5 }),
    item({ kind: "dishwasher", label: "DW-24", leftIn: 75, widthIn: 26.25 }),
    item({
      kind: "base_cabinet",
      label: "B15",
      leftIn: 101.25,
      widthIn: 17.5,
      fronts: [front({ kind: "door", label: "B15 door", widthIn: 17.5 })],
    }),
    item({ kind: "end_panel", label: "REPV2496", leftIn: 118.75, widthIn: 5.375, heightIn: 96 }),
    item({ kind: "refrigerator", label: "FRIDGE-36", leftIn: 124.125, widthIn: 27.625, heightIn: 70 }),
    item({
      kind: "wall_cabinet",
      label: "FRIDGE-BRIDGE",
      leftIn: 124.5,
      widthIn: 32,
      heightIn: 18,
      bottomIn: 78,
      fronts: [
        front({ kind: "door", label: "Bridge left", widthIn: 16, heightIn: 18 }),
        front({ kind: "door", label: "Bridge right", widthIn: 16, heightIn: 18 }),
      ],
    }),
    item({ kind: "end_panel", label: "REP-RIGHT", leftIn: 151.75, widthIn: 5.375, heightIn: 96 }),
    item({
      kind: "wall_cabinet",
      label: "upper-door-1",
      leftIn: 32,
      widthIn: 16.2,
      fronts: [front({ kind: "door", label: "Door 1", widthIn: 16.2 })],
    }),
    item({
      kind: "wall_cabinet",
      label: "upper-door-2",
      leftIn: 48.2,
      widthIn: 16.1,
      fronts: [front({ kind: "door", label: "Door 2", widthIn: 16.1 })],
    }),
    item({ kind: "wall_filler", label: "false-filler", leftIn: 64.3, widthIn: 17.375 }),
    item({
      kind: "wall_cabinet",
      label: "upper-door-3",
      leftIn: 81.7,
      widthIn: 16.4,
      fronts: [front({ kind: "door", label: "Door 3", widthIn: 16.4 })],
    }),
    item({
      kind: "wall_cabinet",
      label: "upper-door-4",
      leftIn: 98.1,
      widthIn: 16.2,
      fronts: [front({ kind: "door", label: "Door 4", widthIn: 16.2 })],
    }),
  ];

  it("locks appliance stacks, snaps cabinets, preserves thin fridge panels and removes the false wide filler", () => {
    const result = calibrateFlipKitchenDetection({
      items: drifted,
      wallLengthIn: 144,
      wallHeightIn: 96,
    });
    const range = byLabel(result.items, "RANGE-30");
    const microwave = byLabel(result.items, "OTR-30");
    const sinkBase = byLabel(result.items, "SB36");
    const dishwasher = byLabel(result.items, "DW-24");
    const base15 = byLabel(result.items, "B15");
    const fridge = byLabel(result.items, "FRIDGE-36");
    const fridgeBridge = byLabel(result.items, "FRIDGE-BRIDGE");
    const leftPanel = byLabel(result.items, "REPV2496");
    const rightPanel = byLabel(result.items, "REP-RIGHT");

    expect(range.widthIn).toBe(30);
    expect(range.aiWidthIn).toBe(35);
    expect(microwave.widthIn).toBe(30);
    expect(microwave.leftIn).toBe(range.leftIn);
    expect(sinkBase.widthIn).toBe(36);
    expect(dishwasher.widthIn).toBe(24);
    expect(dishwasher.aiWidthIn).toBe(26.25);
    expect(base15.widthIn).toBe(15);
    expect(fridge.widthIn).toBe(36);
    expect(fridge.aiWidthIn).toBe(27.625);
    expect(fridgeBridge.widthIn).toBe(36);
    expect(fridgeBridge.leftIn).toBe(fridge.leftIn);
    expect(leftPanel.widthIn).toBeLessThanOrEqual(1.5);
    expect(leftPanel.widthIn).toBeGreaterThanOrEqual(0.75);
    expect(rightPanel.widthIn).toBeLessThanOrEqual(1.5);
    expect(rightPanel.widthIn).toBeGreaterThanOrEqual(0.75);
    expect(result.items.some((entry) => entry.label === "false-filler" && entry.kind === "wall_filler")).toBe(
      false,
    );
    expect(result.items.some((entry) => (entry.widthIn ?? 0) === 17.375)).toBe(false);

    const mergedUppers = result.items.filter(
      (entry) => entry.kind === "wall_cabinet" && entry.fronts.length >= 2 && entry.label !== "FRIDGE-BRIDGE",
    );
    expect(mergedUppers.length).toBeGreaterThanOrEqual(1);
    expect(mergedUppers.every((entry) => entry.fronts.length >= 2)).toBe(true);
  });
});

describe("Project 30005 114 in oak range-wall benchmark", () => {
  const drifted = [
    item({
      kind: "base_cabinet",
      label: "base-left",
      leftIn: 0,
      widthIn: 34.5,
      fronts: [front({ kind: "door", label: "Left base door", widthIn: 34.5 })],
    }),
    item({ kind: "range", label: "RANGE-30", leftIn: 34.5, widthIn: 35.875 }),
    item({
      kind: "base_cabinet",
      label: "base-right",
      leftIn: 70.375,
      widthIn: 31.25,
      fronts: [front({ kind: "door", label: "Right base door", widthIn: 31.25 })],
    }),
    item({
      kind: "wall_cabinet",
      label: "upper-left",
      leftIn: 0,
      widthIn: 34.2,
      fronts: [front({ kind: "door", label: "Left upper door", widthIn: 34.2 })],
    }),
    item({
      kind: "microwave",
      label: "OTR-30",
      leftIn: 35.1,
      widthIn: 27.875,
      heightIn: 16,
      bottomIn: 54,
    }),
    item({
      kind: "wall_cabinet",
      label: "range-bridge",
      leftIn: 35.4,
      widthIn: 26.5,
      heightIn: 15,
      bottomIn: 70,
      fronts: [
        front({ kind: "door", label: "Bridge left", widthIn: 13.2, heightIn: 15 }),
        front({ kind: "door", label: "Bridge right", widthIn: 13.3, heightIn: 15 }),
      ],
    }),
    item({
      kind: "wall_cabinet",
      label: "wall-right-1",
      leftIn: 63.2,
      widthIn: 17.625,
      fronts: [front({ kind: "door", label: "Right door 1", widthIn: 17.625 })],
    }),
    item({
      kind: "wall_cabinet",
      label: "wall-right-2",
      leftIn: 80.825,
      widthIn: 21.125,
      fronts: [front({ kind: "door", label: "Right door 2", widthIn: 21.125 })],
    }),
  ];

  it("locks the 30 in range stack and merges the split 2-door upper", () => {
    const result = calibrateFlipKitchenDetection({
      items: drifted,
      wallLengthIn: 114,
      wallHeightIn: 96,
      fiducials: [
        { kind: "outlet_plate", widthIn: 3.05, heightIn: 4.85, confidence: 0.88 },
      ],
    });
    const range = byLabel(result.items, "RANGE-30");
    const microwave = byLabel(result.items, "OTR-30");
    const bridge = byLabel(result.items, "range-bridge");
    expect(range.widthIn).toBe(30);
    expect(range.aiWidthIn).toBe(35.875);
    expect(microwave.widthIn).toBe(30);
    expect(bridge.widthIn).toBe(30);
    expect(microwave.leftIn).toBe(range.leftIn);
    expect(bridge.leftIn).toBe(range.leftIn);
    expect(bridge.fronts).toHaveLength(2);

    expect(result.items.some((entry) => entry.label === "wall-right-1")).toBe(false);
    expect(result.items.some((entry) => entry.label === "wall-right-2")).toBe(false);
    const merged = result.items.find(
      (entry) =>
        entry.kind === "wall_cabinet" &&
        entry.fronts.some((frontItem) => frontItem.label === "Right door 1") &&
        entry.fronts.some((frontItem) => frontItem.label === "Right door 2"),
    );
    expect(merged).toBeTruthy();
    expect(merged!.fronts).toHaveLength(2);
    expect(FLIP_STANDARD_DOUBLE_DOOR_UPPER_WIDTHS_IN).toContain(merged!.widthIn);
    expect(merged!.leftIn ?? 0).toBeGreaterThan((range.leftIn ?? 0) + (range.widthIn ?? 0) - 0.1);
    const leftUpper = byLabel(result.items, "upper-left");
    expect(leftUpper.leftIn ?? 0).toBeLessThan(range.leftIn ?? 0);
    expect(result.notes.join(" ")).toContain("appliance stack remains the primary scale ruler");
  });
});

describe("Switch-plate cross-check and customer overrides", () => {
  it("nudges wall-plane scale from a standard plate when no appliance stack is present", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "wall_cabinet",
          label: "W3030",
          leftIn: 10,
          widthIn: 32.4,
          fronts: [
            front({ kind: "door", label: "Left", widthIn: 16.2 }),
            front({ kind: "door", label: "Right", widthIn: 16.2 }),
          ],
        }),
      ],
      wallLengthIn: 96,
      wallHeightIn: 96,
      fiducials: [{ kind: "switch_plate", widthIn: 3.025, heightIn: 4.95, confidence: 0.92 }],
    });
    const cabinet = byLabel(result.items, "W3030");
    expect(cabinet.aiWidthIn).toBe(32.4);
    expect(cabinet.widthIn).toBe(30);
    expect(result.notes.join(" ")).toMatch(/switch-plate|single-gang plate/i);
  });

  it("ignores an oversized plate and never changes a tape-confirmed wall length", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "base_cabinet",
          label: "B24",
          leftIn: 0,
          widthIn: 24.4,
          fronts: [front({ kind: "door", label: "Door", widthIn: 24.4 })],
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
      fiducials: [{ kind: "outlet_plate", widthIn: 6.4, heightIn: 6.6, confidence: 0.9 }],
    });
    expect(byLabel(result.items, "B24").widthIn).toBe(24);
    expect(result.notes.join(" ")).toContain("outside a standard single-gang");
  });

  it("does not overwrite a customer-edited or tape-confirmed width", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "dishwasher",
          label: "DW-edited",
          leftIn: 40,
          widthIn: 23.5,
          source: "customer",
        }),
        item({
          kind: "range",
          label: "RANGE-taped",
          leftIn: 0,
          widthIn: 31,
          tapeConfirmed: true,
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    expect(byLabel(result.items, "DW-edited").widthIn).toBe(23.5);
    expect(byLabel(result.items, "RANGE-taped").widthIn).toBe(31);
  });
});

describe("Project 30006 and 30007 real-photo calibration guards", () => {
  it("anchors cropped or implausibly short base and dishwasher heights to 34.5 in", () => {
    const croppedDoor = front({
      kind: "door",
      label: "Cropped base door",
      widthIn: 18,
      heightIn: 14.375,
    });
    croppedDoor.needsInput = true;
    croppedDoor.needsInputReason = "Door is cropped at the bottom of the photo.";
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "base_cabinet",
          label: "B18-cropped",
          leftIn: 0,
          widthIn: 18,
          heightIn: 14.375,
          aiHeightIn: 14.375,
          bbox: [0.05, 0.62, 0.18, 0.37],
          fronts: [croppedDoor],
        }),
        item({
          kind: "dishwasher",
          label: "DW-short",
          leftIn: 18,
          widthIn: 24,
          heightIn: 25.375,
          aiHeightIn: 25.375,
          bbox: [0.24, 0.7, 0.16, 0.2],
        }),
        item({
          kind: "wall_cabinet",
          label: "W3030",
          leftIn: 0,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "wall_cabinet",
          label: "BRIDGE-18",
          leftIn: 36,
          widthIn: 30,
          heightIn: 18,
          bottomIn: 72,
        }),
        item({
          kind: "tall_cabinet",
          label: "PANTRY-90",
          leftIn: 72,
          widthIn: 24,
          heightIn: 90,
          bottomIn: 0,
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    const base = byLabel(result.items, "B18-cropped");
    const dishwasher = byLabel(result.items, "DW-short");
    expect(base.heightIn).toBe(34.5);
    expect(base.bottomIn).toBe(0);
    expect(base.aiHeightIn).toBe(14.375);
    expect(base.notes).toContain("Base height anchored to standard 34.5 in");
    expect(base.fronts[0]!.needsInput).toBe(true);
    expect(base.fronts[0]!.heightIn).toBe(14.375);
    expect(base.fronts[0]!.needsInputReason).toContain("cropped at the bottom");
    expect(dishwasher.heightIn).toBe(34.5);
    expect(dishwasher.bottomIn).toBe(0);
    expect(dishwasher.aiHeightIn).toBe(25.375);
    expect(byLabel(result.items, "W3030").heightIn).toBe(30);
    expect(byLabel(result.items, "BRIDGE-18").heightIn).toBe(18);
    expect(byLabel(result.items, "PANTRY-90").heightIn).toBe(90);
    expect(result.notes.join(" ")).toContain("Base height anchored to standard 34.5 in");
  });

  it("does not rewrite a customer-edited or wall-hung base height", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "base_cabinet",
          label: "B-edited",
          leftIn: 0,
          widthIn: 24,
          heightIn: 22,
          source: "customer",
        }),
        item({
          kind: "base_cabinet",
          label: "Wall-hung base",
          leftIn: 30,
          widthIn: 24,
          heightIn: 18,
          bottomIn: 12,
        }),
      ],
      wallLengthIn: 96,
      wallHeightIn: 96,
    });
    expect(byLabel(result.items, "B-edited").heightIn).toBe(22);
    expect(byLabel(result.items, "Wall-hung base").heightIn).toBe(18);
  });

  it("shifts a 24 in pantry back inside a 120 in wall", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "tall_cabinet",
          label: "PANTRY-24",
          leftIn: 102,
          widthIn: 24,
          heightIn: 90,
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    const pantry = byLabel(result.items, "PANTRY-24");
    expect(pantry.leftIn).toBeGreaterThanOrEqual(0);
    expect((pantry.leftIn ?? 0) + (pantry.widthIn ?? 0)).toBeLessThanOrEqual(120);
    expect(pantry.leftIn).toBe(96);
    expect(pantry.notes).toContain("shifted to stay inside the wall bounds");
    expect(result.notes.join(" ")).toContain("shifted to stay inside the 120 in wall bounds");
  });

  it("flags an edge-cropped range and microwave instead of trusting a short width", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "range",
          label: "RANGE-cropped",
          leftIn: 0,
          widthIn: 23,
          aiWidthIn: 23,
        }),
        item({
          kind: "hood",
          label: "HOOD-cropped",
          leftIn: 0,
          widthIn: 23,
          aiWidthIn: 23,
          heightIn: 18,
          bottomIn: 60,
        }),
        item({
          kind: "microwave",
          label: "MW-cropped",
          leftIn: 0.2,
          widthIn: 10,
          aiWidthIn: 10,
          heightIn: 16,
          bottomIn: 54,
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    for (const label of ["RANGE-cropped", "HOOD-cropped", "MW-cropped"]) {
      const appliance = byLabel(result.items, label);
      expect(appliance.needsInput).toBe(true);
      expect(appliance.needsInputReason).toContain(
        "Appliance appears cropped at the photo edge — confirm full width.",
      );
    }
  });

  it("does not merge or expand an upper across a detected window", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "wall_cabinet",
          label: "upper-left",
          leftIn: 12,
          widthIn: 15,
          fronts: [front({ kind: "door", label: "Left door", widthIn: 15 })],
        }),
        item({
          kind: "window",
          label: "Sink window",
          leftIn: 28,
          widthIn: 24,
          heightIn: 36,
          bottomIn: 42,
        }),
        item({
          kind: "wall_cabinet",
          label: "upper-right",
          leftIn: 27.2,
          widthIn: 15.2,
          fronts: [front({ kind: "door", label: "Right door", widthIn: 15.2 })],
        }),
        item({
          kind: "wall_cabinet",
          label: "corner-upper",
          leftIn: 20,
          widthIn: 18,
          heightIn: 30,
          bottomIn: 54,
          fronts: [
            front({ kind: "door", label: "Corner left", widthIn: 9 }),
            front({ kind: "door", label: "Corner right", widthIn: 9 }),
          ],
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    expect(result.items.some((entry) => entry.label === "upper-left")).toBe(true);
    expect(result.items.some((entry) => entry.label === "upper-right")).toBe(true);
    const windowItem = byLabel(result.items, "Sink window");
    for (const upper of result.items.filter((entry) => entry.kind === "wall_cabinet")) {
      const overlap =
        Math.min((upper.leftIn ?? 0) + (upper.widthIn ?? 0), (windowItem.leftIn ?? 0) + (windowItem.widthIn ?? 0)) -
        Math.max(upper.leftIn ?? 0, windowItem.leftIn ?? 0);
      expect(overlap).toBeLessThan(0.001);
    }
  });
});

function horizontalOverlapIn(a: FlipPreparedItem, b: FlipPreparedItem): number {
  return (
    Math.min((a.leftIn ?? 0) + (a.widthIn ?? 0), (b.leftIn ?? 0) + (b.widthIn ?? 0)) -
    Math.max(a.leftIn ?? 0, b.leftIn ?? 0)
  );
}

describe("Phase 2 live-test calibration regressions", () => {
  it("anchors uncropped 37 in bases, clears a fridge-bridge overlap, and lifts the microwave upper", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "base_cabinet",
          label: "B36-uncropped",
          leftIn: 0,
          widthIn: 36,
          heightIn: 37.375,
          aiHeightIn: 37.375,
          bottomIn: 0,
          bbox: [0.05, 0.45, 0.22, 0.4],
        }),
        item({
          kind: "base_cabinet",
          label: "SB36-uncropped",
          leftIn: 36,
          widthIn: 36,
          heightIn: 36.25,
          aiHeightIn: 36.25,
          bottomIn: 0,
          bbox: [0.28, 0.46, 0.22, 0.39],
        }),
        item({ kind: "range", label: "RANGE-30", leftIn: 72, widthIn: 30, heightIn: 36 }),
        item({
          kind: "microwave",
          label: "OTR-30",
          leftIn: 72,
          widthIn: 30,
          heightIn: 16,
          bottomIn: 54,
        }),
        item({
          kind: "wall_cabinet",
          label: "upper-over-microwave",
          leftIn: 72,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "refrigerator",
          label: "FRIDGE-36",
          leftIn: 108,
          widthIn: 36,
          heightIn: 70,
        }),
        item({
          kind: "wall_cabinet",
          label: "FRIDGE-BRIDGE",
          leftIn: 108,
          widthIn: 36,
          heightIn: 18,
          bottomIn: 78,
        }),
        item({
          kind: "wall_cabinet",
          label: "triple-door-upper",
          leftIn: 96,
          widthIn: 36,
          heightIn: 30,
          bottomIn: 54,
          fronts: [
            front({ kind: "door", label: "Door A", widthIn: 12 }),
            front({ kind: "door", label: "Door B", widthIn: 12 }),
            front({ kind: "door", label: "Door C", widthIn: 12 }),
          ],
        }),
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });

    const leftBase = byLabel(result.items, "B36-uncropped");
    const sinkBase = byLabel(result.items, "SB36-uncropped");
    expect(leftBase.heightIn).toBe(34.5);
    expect(leftBase.bottomIn).toBe(0);
    expect(leftBase.aiHeightIn).toBe(37.375);
    expect(sinkBase.heightIn).toBe(34.5);
    expect(sinkBase.aiHeightIn).toBe(36.25);

    const fridgeBridge = byLabel(result.items, "FRIDGE-BRIDGE");
    const triple = byLabel(result.items, "triple-door-upper");
    expect(horizontalOverlapIn(triple, fridgeBridge)).toBeLessThanOrEqual(0);

    const microwave = byLabel(result.items, "OTR-30");
    const microwaveUpper = byLabel(result.items, "upper-over-microwave");
    expect(microwaveUpper.bottomIn ?? 0).toBeGreaterThanOrEqual(
      (microwave.bottomIn ?? 0) + (microwave.heightIn ?? 0) - 0.001,
    );
    expect((microwaveUpper.bottomIn ?? 0) + (microwaveUpper.heightIn ?? 0)).toBeLessThanOrEqual(96);
  });

  it("anchors ADA bases to 32.5 in and keeps the original AI height", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "base_cabinet",
          label: "ADA-B30",
          leftIn: 0,
          widthIn: 30,
          heightIn: 34.5,
          aiHeightIn: 34.5,
        }),
        item({
          kind: "dishwasher",
          label: "ADA-DW",
          leftIn: 30,
          widthIn: 24,
          heightIn: 34.5,
          aiHeightIn: 34.5,
        }),
      ],
      wallLengthIn: 96,
      wallHeightIn: 96,
      isAda: true,
    });
    const base = byLabel(result.items, "ADA-B30");
    const dishwasher = byLabel(result.items, "ADA-DW");
    expect(base.heightIn).toBe(32.5);
    expect(base.bottomIn).toBe(0);
    expect(base.aiHeightIn).toBe(34.5);
    expect(base.notes).toContain("Base height anchored to ADA 32.5 in");
    expect(dishwasher.heightIn).toBe(32.5);
    expect(dishwasher.bottomIn).toBe(0);
  });

  it("counts NEEDS INPUT cropped bases in the base-run sum and de-overlaps open shelving", () => {
    const cropped = item({
      kind: "base_cabinet",
      label: "B24-cropped",
      leftIn: 0,
      widthIn: 24,
      heightIn: 16,
      aiHeightIn: 16,
      needsInput: true,
      needsInputReason: "Base is cropped at the bottom of the photo.",
      bbox: [0.02, 0.7, 0.18, 0.29],
    });
    const result = calibrateFlipKitchenDetection({
      items: [
        cropped,
        item({
          kind: "base_cabinet",
          label: "B36",
          leftIn: 24,
          widthIn: 36,
          heightIn: 18,
          needsInput: true,
          needsInputReason: "Floor cropped.",
          bbox: [0.22, 0.68, 0.28, 0.31],
        }),
        item({
          kind: "range",
          label: "RANGE-30",
          leftIn: 60,
          widthIn: 30,
        }),
        item({
          kind: "base_cabinet",
          label: "B30",
          leftIn: 90,
          widthIn: 30,
        }),
        item({
          kind: "wall_cabinet",
          label: "W3030",
          leftIn: 0,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "wall_cabinet",
          label: "open shelving",
          leftIn: 24,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 54,
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });

    const croppedBase = byLabel(result.items, "B24-cropped");
    expect(croppedBase.needsInput).toBe(true);
    expect(croppedBase.heightIn).toBe(34.5);
    expect(croppedBase.aiHeightIn).toBe(16);

    const summary = summarizeFlipWallRun(
      result.items.map((entry) => ({
        kind: entry.kind,
        widthIn: entry.widthIn,
        needsInput: entry.needsInput,
      })),
      120,
    );
    expect(summary.baseCoveredIn).toBeGreaterThan(0);
    expect(summary.baseCoveredIn).toBeGreaterThanOrEqual(24 + 36 + 30 + 30 - 0.1);
    expect(summary.gapIn).toBeLessThan(120);

    const upper = byLabel(result.items, "W3030");
    const shelving = byLabel(result.items, "open shelving");
    expect(horizontalOverlapIn(upper, shelving)).toBeLessThanOrEqual(0);
  });

  it("locks a 34.75 in dishwasher to 24 in and clears a 0.25 in window overlap", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "wall_cabinet",
          label: "left-upper-9",
          leftIn: 0,
          widthIn: 9,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "window",
          label: "Wall 2 window",
          leftIn: 8.75,
          widthIn: 30,
          heightIn: 36,
          bottomIn: 42,
        }),
        item({
          kind: "dishwasher",
          label: "DW-wide",
          leftIn: 48,
          widthIn: 34.75,
          aiWidthIn: 34.75,
          heightIn: 31.75,
          aiHeightIn: 31.75,
        }),
        item({
          kind: "base_cabinet",
          label: "angled-base",
          leftIn: 0,
          widthIn: 24,
          heightIn: 30.75,
          aiHeightIn: 30.75,
        }),
        item({
          kind: "microwave",
          label: "OTR-30",
          leftIn: 72,
          widthIn: 30,
          heightIn: 16,
          bottomIn: 54,
        }),
        item({
          kind: "wall_cabinet",
          label: "upper-over-otr",
          leftIn: 72,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 56,
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });

    const dishwasher = byLabel(result.items, "DW-wide");
    expect(dishwasher.widthIn).toBe(24);
    expect(dishwasher.aiWidthIn).toBe(34.75);
    expect(dishwasher.heightIn).toBe(34.5);

    const angled = byLabel(result.items, "angled-base");
    expect(angled.heightIn).toBe(34.5);
    expect(angled.aiHeightIn).toBe(30.75);

    const leftUpper = byLabel(result.items, "left-upper-9");
    const windowItem = byLabel(result.items, "Wall 2 window");
    expect(horizontalOverlapIn(leftUpper, windowItem)).toBeLessThanOrEqual(0);

    const microwave = byLabel(result.items, "OTR-30");
    const upper = byLabel(result.items, "upper-over-otr");
    expect(upper.bottomIn ?? 0).toBeGreaterThanOrEqual(
      (microwave.bottomIn ?? 0) + (microwave.heightIn ?? 0) - 0.001,
    );
  });

  it("unpiles base cabinets clamped onto the right edge of a 132 in wall", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "Base 1", leftIn: 0, widthIn: 36 }),
        item({ kind: "base_cabinet", label: "Base 2", leftIn: 108, widthIn: 21 }),
        item({ kind: "base_cabinet", label: "Base 3", leftIn: 108, widthIn: 24 }),
        item({ kind: "base_cabinet", label: "Base 4", leftIn: 123, widthIn: 18 }),
        item({
          kind: "range",
          label: "Cooktop",
          leftIn: 80.625,
          widthIn: 51.375,
          heightIn: 8,
          bottomIn: 34.5,
        }),
      ],
      wallLengthIn: 132,
      wallHeightIn: 96,
    });
    const bases = ["Base 1", "Base 2", "Base 3", "Base 4"].map((label) => byLabel(result.items, label));
    const ordered = [...bases].sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
    for (let index = 1; index < ordered.length; index += 1) {
      expect(horizontalOverlapIn(ordered[index - 1]!, ordered[index]!)).toBeLessThanOrEqual(0.1);
    }
    for (const base of bases) {
      expect(base.leftIn ?? 0).toBeGreaterThanOrEqual(0);
      expect((base.leftIn ?? 0) + (base.widthIn ?? 0)).toBeLessThanOrEqual(132.001);
    }
    const cooktop = byLabel(result.items, "Cooktop");
    expect(cooktop.kind).toBe("range");
    const summary = summarizeFlipWallRun(
      result.items.map((entry) => ({
        kind: entry.kind,
        label: entry.label,
        leftIn: entry.leftIn,
        widthIn: entry.widthIn,
        heightIn: entry.heightIn,
        bottomIn: entry.bottomIn,
        needsInput: entry.needsInput,
      })),
      132,
    );
    expect(summary.baseCoveredIn).toBeLessThanOrEqual(132.1);
    expect(summary.baseCoveredIn).toBeGreaterThan(80);
  });

  it("does not count a wall oven inside a tall oven tower in the base-run sum", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B24", leftIn: 0, widthIn: 24 }),
        item({
          kind: "tall_cabinet",
          label: "Oven tower",
          leftIn: 24,
          widthIn: 30,
          heightIn: 96,
          bottomIn: 0,
        }),
        item({
          kind: "range",
          label: "Wall oven",
          leftIn: 24,
          widthIn: 30,
          heightIn: 24,
          bottomIn: 30,
        }),
        item({ kind: "base_cabinet", label: "B36", leftIn: 54, widthIn: 36 }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    const summary = summarizeFlipWallRun(
      result.items.map((entry) => ({
        kind: entry.kind,
        label: entry.label,
        leftIn: entry.leftIn,
        widthIn: entry.widthIn,
        heightIn: entry.heightIn,
        bottomIn: entry.bottomIn,
      })),
      120,
    );
    expect(summary.baseCoveredIn).toBeLessThan(24 + 30 + 36 + 1);
    expect(summary.baseCoveredIn).toBeGreaterThan(24 + 30 + 36 - 1);
  });

  it("stops standard uppers at a fridge or oven tower and keeps a true over-fridge bridge", () => {
    const fridgeBleed = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "SB36", leftIn: 67.5, widthIn: 36 }),
        item({
          kind: "wall_cabinet",
          label: "Wall cabinet above sink right",
          leftIn: 103.125,
          widthIn: 20.125,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "refrigerator",
          label: "FRIDGE-36",
          leftIn: 103.5,
          widthIn: 36,
          heightIn: 70,
        }),
        item({
          kind: "wall_cabinet",
          label: "Wall cabinet above refrigerator",
          leftIn: 103.5,
          widthIn: 36,
          heightIn: 18,
          bottomIn: 78,
        }),
        item({ kind: "base_cabinet", label: "Right base", leftIn: 139.5, widthIn: 4.5 }),
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });
    const fridge = byLabel(fridgeBleed.items, "FRIDGE-36");
    const sinkUpper = fridgeBleed.items.find((entry) => entry.label === "Wall cabinet above sink right");
    if (sinkUpper) {
      expect(horizontalOverlapIn(sinkUpper, fridge)).toBeLessThanOrEqual(0.1);
    }
    const bridge = byLabel(fridgeBleed.items, "Wall cabinet above refrigerator");
    expect(bridge.bottomIn ?? 0).toBeGreaterThanOrEqual((fridge.bottomIn ?? 0) + (fridge.heightIn ?? 0) - 0.5);
    expect(horizontalOverlapIn(bridge, fridge)).toBeGreaterThan(20);

    const cropped = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "refrigerator",
          label: "Cropped fridge",
          leftIn: 0,
          widthIn: 8.625,
          heightIn: 70,
        }),
        item({
          kind: "wall_cabinet",
          label: "Wall cabinet far left",
          leftIn: 6.875,
          widthIn: 47.875,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({ kind: "base_cabinet", label: "B36", leftIn: 8.625, widthIn: 36 }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    const croppedFridge = byLabel(cropped.items, "Cropped fridge");
    const farLeft = byLabel(cropped.items, "Wall cabinet far left");
    expect(horizontalOverlapIn(farLeft, croppedFridge)).toBeLessThanOrEqual(0.1);
    expect(farLeft.leftIn ?? 0).toBeGreaterThanOrEqual(
      (croppedFridge.leftIn ?? 0) + (croppedFridge.widthIn ?? 0) - 0.1,
    );

    const towerWall = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B24", leftIn: 0, widthIn: 24 }),
        item({
          kind: "tall_cabinet",
          label: "Oven tower 96",
          leftIn: 60,
          widthIn: 30,
          heightIn: 96,
        }),
        item({
          kind: "wall_cabinet",
          label: "Upper inside oven tower",
          leftIn: 62,
          widthIn: 24,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "wall_cabinet",
          label: "Upper A",
          leftIn: 24,
          widthIn: 18,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "wall_cabinet",
          label: "Upper B",
          leftIn: 36.625,
          widthIn: 18,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({ kind: "base_cabinet", label: "B30", leftIn: 90, widthIn: 30 }),
      ],
      wallLengthIn: 132,
      wallHeightIn: 96,
    });
    const tower = byLabel(towerWall.items, "Oven tower 96");
    const inside = towerWall.items.find((entry) => entry.label === "Upper inside oven tower");
    if (inside) {
      expect(horizontalOverlapIn(inside, tower)).toBeLessThanOrEqual(0.1);
    }
    const uppers = towerWall.items.filter((entry) => entry.kind === "wall_cabinet");
    for (let i = 0; i < uppers.length; i += 1) {
      for (let j = i + 1; j < uppers.length; j += 1) {
        const a = uppers[i]!;
        const b = uppers[j]!;
        const vertical =
          Math.min((a.bottomIn ?? 0) + (a.heightIn ?? 0), (b.bottomIn ?? 0) + (b.heightIn ?? 0)) -
          Math.max(a.bottomIn ?? 0, b.bottomIn ?? 0);
        if (vertical <= 0.1) continue;
        expect(horizontalOverlapIn(a, b)).toBeLessThanOrEqual(0.1);
      }
    }
  });

  it("flags a 44.5 in fridge and a 44.875 in microwave as NEEDS INPUT", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "refrigerator",
          label: "Apartment fridge",
          leftIn: 12,
          widthIn: 44.5,
          aiWidthIn: 44.5,
          heightIn: 70,
        }),
        item({
          kind: "base_cabinet",
          label: "B18",
          leftIn: 60,
          widthIn: 18,
        }),
        item({
          kind: "microwave",
          label: "Wide microwave",
          leftIn: 78,
          widthIn: 44.875,
          aiWidthIn: 44.875,
          heightIn: 16,
          bottomIn: 54,
        }),
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });
    const fridge = byLabel(result.items, "Apartment fridge");
    const microwave = byLabel(result.items, "Wide microwave");
    expect(fridge.needsInput).toBe(true);
    expect(fridge.needsInputReason).toContain("24–42 in");
    expect(microwave.needsInput).toBe(true);
    expect(microwave.needsInputReason).toContain("18–36 in");
  });

  it("treats a range hood as a hard barrier and keeps a true over-hood bridge", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B36", leftIn: 0, widthIn: 36 }),
        item({
          kind: "hood",
          label: "decorative range_hood",
          leftIn: 98.125,
          widthIn: 36,
          heightIn: 25.25,
          bottomIn: 54.75,
        }),
        item({
          kind: "wall_cabinet",
          label: "wall_cabinet",
          leftIn: 98.625,
          widthIn: 30,
          heightIn: 28.5,
          bottomIn: 48.375,
        }),
        item({
          kind: "wall_cabinet",
          label: "bridge over hood",
          leftIn: 98.125,
          widthIn: 36,
          heightIn: 16,
          bottomIn: 80,
        }),
        item({ kind: "base_cabinet", label: "Right base", leftIn: 140, widthIn: 36 }),
      ],
      wallLengthIn: 180,
      wallHeightIn: 96,
    });
    const hood = byLabel(result.items, "decorative range_hood");
    const colliding = result.items.find((entry) => entry.label === "wall_cabinet");
    if (colliding) {
      expect(horizontalOverlapIn(colliding, hood)).toBeLessThanOrEqual(0.1);
      expect(colliding.widthIn ?? 0).toBeGreaterThanOrEqual(6);
    }
    const bridge = byLabel(result.items, "bridge over hood");
    expect(bridge.bottomIn ?? 0).toBeGreaterThanOrEqual((hood.bottomIn ?? 0) + (hood.heightIn ?? 0) - 1);
    expect(horizontalOverlapIn(bridge, hood)).toBeGreaterThan(20);

    const microwaveWall = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "microwave",
          label: "OTR microwave",
          leftIn: 60,
          widthIn: 30,
          heightIn: 16,
          bottomIn: 54,
        }),
        item({
          kind: "wall_cabinet",
          label: "standard wall cabinet",
          leftIn: 58,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "wall_cabinet",
          label: "upper over microwave",
          leftIn: 60,
          widthIn: 30,
          heightIn: 18,
          bottomIn: 70,
        }),
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });
    const microwave = byLabel(microwaveWall.items, "OTR microwave");
    const standard = microwaveWall.items.find((entry) => entry.label === "standard wall cabinet");
    if (standard) {
      expect(horizontalOverlapIn(standard, microwave)).toBeLessThanOrEqual(0.1);
    }
    const overMicrowave = byLabel(microwaveWall.items, "upper over microwave");
    expect(overMicrowave.bottomIn ?? 0).toBeGreaterThanOrEqual(
      (microwave.bottomIn ?? 0) + (microwave.heightIn ?? 0) - 1,
    );
  });

  it("counts NEEDS INPUT pantry, oven housing, bases, and appliances in the base-run sum", () => {
    const needs = {
      needsInput: true,
      needsInputReason: "NEEDS INPUT",
    };
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "tall_cabinet",
          label: "Pantry",
          leftIn: 0,
          widthIn: 24,
          heightIn: 96,
          ...needs,
        }),
        item({
          kind: "tall_cabinet",
          label: "Oven housing",
          leftIn: 24,
          widthIn: 30,
          heightIn: 96,
          ...needs,
        }),
        item({ kind: "base_cabinet", label: "B18-a", leftIn: 54, widthIn: 18, ...needs }),
        item({ kind: "base_cabinet", label: "B15", leftIn: 72, widthIn: 15, ...needs }),
        item({ kind: "base_cabinet", label: "B18-b", leftIn: 87, widthIn: 18, ...needs }),
        item({ kind: "base_cabinet", label: "B12", leftIn: 105, widthIn: 12, ...needs }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    const summary = summarizeFlipWallRun(
      result.items.map((entry) => ({
        kind: entry.kind,
        label: entry.label,
        leftIn: entry.leftIn,
        widthIn: entry.widthIn,
        heightIn: entry.heightIn,
        bottomIn: entry.bottomIn,
        needsInput: entry.needsInput,
      })),
      120,
    );
    expect(summary.baseCoveredIn).toBeGreaterThanOrEqual(96.75 - 0.2);
    expect(summary.baseCoveredIn).toBeGreaterThan(0);
    expect(result.items.filter((entry) => entry.needsInput).length).toBeGreaterThan(0);

    const wall11 = summarizeFlipWallRun(
      [
        { kind: "refrigerator", label: "Fridge", widthIn: 36, needsInput: false },
        { kind: "base_cabinet", label: "B24", widthIn: 24, needsInput: true },
        { kind: "base_cabinet", label: "B18", widthIn: 18, needsInput: true },
        { kind: "base_cabinet", label: "B30", widthIn: 30, needsInput: true },
        { kind: "base_cabinet", label: "B15", widthIn: 15, needsInput: true },
        { kind: "range", label: "Range", widthIn: 30, needsInput: false },
        { kind: "dishwasher", label: "DW", widthIn: 24, needsInput: true },
        { kind: "base_filler", label: "Filler", widthIn: 3, needsInput: true },
        {
          kind: "range",
          label: "Cooktop",
          widthIn: 30,
          heightIn: 8,
          bottomIn: 34.5,
          needsInput: true,
        },
        {
          kind: "range",
          label: "Wall oven",
          leftIn: 24,
          widthIn: 30,
          heightIn: 24,
          bottomIn: 30,
          needsInput: true,
        },
        {
          kind: "tall_cabinet",
          label: "Oven housing",
          leftIn: 24,
          widthIn: 30,
          heightIn: 96,
          needsInput: true,
        },
      ],
      172.5,
    );
    expect(wall11.baseCoveredIn).toBe(36 + 24 + 18 + 30 + 15 + 30 + 24 + 3 + 30);
  });

  it("drops a sub-6 in base sliver pinned at the wall edge after clamping", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B36", leftIn: 0, widthIn: 36 }),
        item({ kind: "base_cabinet", label: "B30", leftIn: 36, widthIn: 30 }),
        item({ kind: "range", label: "RANGE-30", leftIn: 66, widthIn: 30 }),
        item({ kind: "base_cabinet", label: "B24", leftIn: 96, widthIn: 24 }),
        item({
          kind: "base_cabinet",
          label: "drawer_bank",
          leftIn: 120,
          widthIn: 18,
        }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    const sliver = result.items.find((entry) => entry.label === "drawer_bank");
    expect(sliver).toBeUndefined();
    for (const entry of result.items) {
      expect((entry.leftIn ?? 0) + (entry.widthIn ?? 0)).toBeLessThanOrEqual(120.001);
      if (entry.kind === "base_cabinet") {
        expect(entry.widthIn ?? 0).toBeGreaterThanOrEqual(6);
      }
    }
    const summary = summarizeFlipWallRun(
      result.items.map((entry) => ({
        kind: entry.kind,
        label: entry.label,
        widthIn: entry.widthIn,
        needsInput: entry.needsInput,
      })),
      120,
    );
    expect(summary.baseCoveredIn).toBeLessThanOrEqual(120.001);
  });

  it("accepts an inclusive 36 in microwave and lifts a floor-level fridge upper", () => {
    const microwaveWall = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "microwave",
          label: "Microwave hood",
          leftIn: 49.125,
          widthIn: 36,
          aiWidthIn: 36,
          heightIn: 16,
          bottomIn: 54,
        }),
        item({ kind: "range", label: "RANGE-36", leftIn: 49.125, widthIn: 36, heightIn: 36 }),
        item({ kind: "base_cabinet", label: "B24", leftIn: 0, widthIn: 24 }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
    });
    const microwave = byLabel(microwaveWall.items, "Microwave hood");
    expect(microwave.widthIn).toBeGreaterThanOrEqual(35.75);
    expect(microwave.widthIn).toBeLessThanOrEqual(36.25);
    expect(microwave.needsInput).toBe(false);

    const fridgeUpperWall = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "refrigerator",
          label: "FRIDGE-36",
          leftIn: 84,
          widthIn: 36,
          heightIn: 70,
        }),
        item({
          kind: "tall_cabinet",
          label: "fridge upper cabinet",
          leftIn: 84,
          widthIn: 36,
          heightIn: 19.75,
          bottomIn: 0,
        }),
        item({ kind: "base_cabinet", label: "B30", leftIn: 0, widthIn: 30 }),
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });
    const fridge = byLabel(fridgeUpperWall.items, "FRIDGE-36");
    const fridgeUpper = byLabel(fridgeUpperWall.items, "fridge upper cabinet");
    expect(fridgeUpper.kind).toBe("wall_cabinet");
    expect(fridgeUpper.bottomIn ?? 0).toBeGreaterThanOrEqual(40);
    expect(fridgeUpper.bottomIn ?? 0).toBeGreaterThanOrEqual(
      (fridge.bottomIn ?? 0) + (fridge.heightIn ?? 0) - 1,
    );
    expect(fridgeUpper.bottomIn ?? 0).not.toBe(0);
  });

  it("flags an out-of-range dishwasher when a 24 in lock cannot fit the wall", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "dishwasher",
          label: "DW-too-wide",
          leftIn: 0,
          widthIn: 34.75,
          aiWidthIn: 34.75,
        }),
      ],
      wallLengthIn: 20,
      wallHeightIn: 96,
    });
    const dishwasher = byLabel(result.items, "DW-too-wide");
    expect(dishwasher.needsInput).toBe(true);
    expect(dishwasher.needsInputReason).toContain("18–24 in");
  });

  it("drops a partial right-edge doorway instead of clamping it inward over cabinets", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B15-right", leftIn: 98, widthIn: 15 }),
        item({ kind: "base_cabinet", label: "B24-right", leftIn: 113, widthIn: 24 }),
        item({
          kind: "wall_cabinet",
          label: "W30-right",
          leftIn: 98,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({
          kind: "door_opening",
          label: "Partial doorway",
          leftIn: 135,
          widthIn: 32,
          heightIn: 80,
          bottomIn: 0,
          aiLeftIn: 135,
          aiWidthIn: 32,
          bbox: [0.938, 0.365, 0.06, 0.585],
          notes: "Partial view of doorway at right edge of wall",
        }),
      ],
      wallLengthIn: 140,
      wallHeightIn: 96,
    });
    expect(result.items.some((entry) => entry.kind === "door_opening")).toBe(false);
    expect(result.items.some((entry) => entry.leftIn === 108 && entry.widthIn === 32)).toBe(false);
    const rightBase = byLabel(result.items, "B24-right");
    expect((rightBase.leftIn ?? 0) + (rightBase.widthIn ?? 0)).toBeGreaterThan(120);
    expect(result.items.filter((entry) => entry.kind === "base_cabinet").length).toBe(2);
  });

  it("never leaves a cabinet overlapping a genuine in-wall door opening", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B24-left", leftIn: 0, widthIn: 24 }),
        item({
          kind: "door_opening",
          label: "Hall door",
          leftIn: 48,
          widthIn: 36,
          heightIn: 80,
          bottomIn: 0,
        }),
        item({ kind: "base_cabinet", label: "B30-over-door", leftIn: 54, widthIn: 30 }),
        item({
          kind: "wall_cabinet",
          label: "W30-over-door",
          leftIn: 50,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({ kind: "base_cabinet", label: "B24-right", leftIn: 108, widthIn: 24 }),
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });
    const door = result.items.find((entry) => entry.kind === "door_opening");
    expect(door).toBeTruthy();
    expect(door?.leftIn).toBe(48);
    expect(door?.widthIn).toBe(36);
    const doorLeft = door!.leftIn ?? 0;
    const doorRight = doorLeft + (door!.widthIn ?? 0);
    for (const cabinet of result.items.filter(
      (entry) =>
        entry.kind === "base_cabinet" ||
        entry.kind === "wall_cabinet" ||
        entry.kind === "tall_cabinet",
    )) {
      const left = cabinet.leftIn ?? 0;
      const right = left + (cabinet.widthIn ?? 0);
      const overlap = Math.min(right, doorRight) - Math.max(left, doorLeft);
      expect(overlap).toBeLessThanOrEqual(0.25);
    }
  });
});

describe("Project 60002 172 in back-wall labeled failure", () => {
  const labeledFailure = [
    item({
      kind: "base_cabinet",
      label: "Left base",
      leftIn: 0,
      widthIn: 24,
      fronts: [front({ kind: "door", label: "Left base door", widthIn: 24 })],
    }),
    item({ kind: "range", label: "Range 30", leftIn: 24, widthIn: 30, aiWidthIn: 30 }),
    item({
      kind: "microwave",
      label: "MW 30",
      leftIn: 24,
      widthIn: 30,
      heightIn: 16,
      bottomIn: 54,
    }),
    item({
      kind: "wall_cabinet",
      label: "Wall 30",
      leftIn: 24,
      widthIn: 30,
      heightIn: 30,
      bottomIn: 54,
      fronts: [
        front({ kind: "door", label: "Range upper left", widthIn: 15 }),
        front({ kind: "door", label: "Range upper right", widthIn: 15 }),
      ],
    }),
    item({
      kind: "window",
      label: "Back window",
      leftIn: 54,
      widthIn: 36,
      heightIn: 36,
      bottomIn: 42,
    }),
    item({
      kind: "base_cabinet",
      label: "Sink base",
      leftIn: 54,
      widthIn: 36,
      fronts: [
        front({ kind: "door", label: "Sink left", widthIn: 18 }),
        front({ kind: "door", label: "Sink right", widthIn: 18 }),
      ],
    }),
    item({ kind: "dishwasher", label: "DW 24", leftIn: 90, widthIn: 24, aiWidthIn: 24 }),
    item({
      kind: "wall_cabinet",
      label: "Wall 24",
      leftIn: 90,
      widthIn: 24,
      heightIn: 30,
      bottomIn: 54,
      fronts: [
        front({ kind: "door", label: "DW upper left", widthIn: 12 }),
        front({ kind: "door", label: "DW upper right", widthIn: 12 }),
      ],
    }),
    item({
      kind: "base_cabinet",
      label: "Narrow base cabinet",
      leftIn: 114,
      widthIn: 12,
      aiWidthIn: 12,
      fronts: [front({ kind: "door", label: "Narrow base door", widthIn: 12 })],
    }),
    item({
      kind: "refrigerator",
      label: "Fridge 36",
      leftIn: 126,
      widthIn: 36,
      aiWidthIn: 36,
      heightIn: 70,
    }),
    item({
      kind: "tall_cabinet",
      label: "Pantry cabinet",
      leftIn: 162,
      widthIn: 10,
      aiWidthIn: 10,
      heightIn: 90,
      fronts: [front({ kind: "door", label: "Pantry door", widthIn: 10, heightIn: 90 })],
    }),
  ];

  it("snaps the single-door pantry to 18 in, keeps the 30 in range, and restores window clearance", () => {
    const result = calibrateFlipKitchenDetection({
      items: labeledFailure,
      wallLengthIn: 172,
      wallHeightIn: 96,
      tapeConfirmed: false,
    });
    const pantry = byLabel(result.items, "Pantry cabinet");
    const range = byLabel(result.items, "Range 30");
    const fridge = byLabel(result.items, "Fridge 36");
    const dishwasher = byLabel(result.items, "DW 24");
    const windowItem = byLabel(result.items, "Back window");
    const narrowBase = byLabel(result.items, "Narrow base cabinet");

    expect(pantry.aiWidthIn).toBe(10);
    expect(pantry.widthIn).toBe(18);
    expect(pantry.widthIn).not.toBe(9);
    expect(range.widthIn).toBe(30);
    expect(fridge.widthIn).toBe(36);
    expect(dishwasher.widthIn).toBe(24);
    expect(result.wallLengthIn).toBeGreaterThanOrEqual(180);

    const windowLeft = windowItem.leftIn ?? 0;
    const windowRight = windowLeft + (windowItem.widthIn ?? 0);
    for (const upper of result.items.filter((entry) => entry.kind === "wall_cabinet")) {
      const upperLeft = upper.leftIn ?? 0;
      const upperRight = upperLeft + (upper.widthIn ?? 0);
      const gapLeft = windowLeft - upperRight;
      const gapRight = upperLeft - windowRight;
      const overlapsWindow = horizontalOverlapIn(upper, windowItem) > 0.001;
      expect(overlapsWindow).toBe(false);
      if (upperRight <= windowLeft + 0.001) {
        expect(gapLeft).toBeGreaterThanOrEqual(2);
      }
      if (upperLeft >= windowRight - 0.001) {
        expect(gapRight).toBeGreaterThanOrEqual(2);
      }
    }

    const restoredUpper = result.items.find(
      (entry) =>
        entry.kind === "wall_cabinet" &&
        horizontalOverlapIn(entry, narrowBase) >= 6,
    );
    expect(restoredUpper).toBeTruthy();
    expect(restoredUpper!.widthIn ?? 0).toBeGreaterThanOrEqual(12);
    expect(restoredUpper!.widthIn ?? 0).toBeLessThanOrEqual(18);
  });

  it("snaps a double-door tall pantry to 24 in or wider and never to 18 or 9", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({
          kind: "tall_cabinet",
          label: "Double pantry",
          leftIn: 0,
          widthIn: 22,
          aiWidthIn: 22,
          heightIn: 90,
          fronts: [
            front({ kind: "door", label: "Left pantry door", widthIn: 11, heightIn: 90 }),
            front({ kind: "door", label: "Right pantry door", widthIn: 11, heightIn: 90 }),
          ],
        }),
        item({ kind: "range", label: "Range 30", leftIn: 24, widthIn: 30 }),
      ],
      wallLengthIn: 96,
      wallHeightIn: 96,
    });
    const pantry = byLabel(result.items, "Double pantry");
    expect(pantry.widthIn).toBeGreaterThanOrEqual(24);
    expect(pantry.widthIn).not.toBe(18);
    expect(pantry.widthIn).not.toBe(9);
  });

  it("never squeezes a standard 30 in range to make room for adjacent cabinets", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B24", leftIn: 0, widthIn: 24 }),
        item({ kind: "range", label: "Range 30", leftIn: 24, widthIn: 30, aiWidthIn: 30 }),
        item({ kind: "base_cabinet", label: "B36", leftIn: 54, widthIn: 36 }),
        item({
          kind: "tall_cabinet",
          label: "Pantry cabinet",
          leftIn: 90,
          widthIn: 10,
          aiWidthIn: 10,
          heightIn: 90,
          fronts: [front({ kind: "door", label: "Pantry door", widthIn: 10 })],
        }),
      ],
      wallLengthIn: 100,
      wallHeightIn: 96,
      tapeConfirmed: true,
    });
    expect(byLabel(result.items, "Range 30").widthIn).toBe(30);
    expect(byLabel(result.items, "Pantry cabinet").widthIn).toBe(18);
  });
});

describe("Project 60003 catalog size validation", () => {
  it("snaps a 20 in fridge bridge to a catalog height and never keeps a 6 in wall cabinet", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B24", leftIn: 0, widthIn: 24 }),
        item({ kind: "range", label: "Range 30", leftIn: 24, widthIn: 30 }),
        item({
          kind: "microwave",
          label: "MW 30",
          leftIn: 24,
          widthIn: 30,
          heightIn: 16,
          bottomIn: 54,
        }),
        item({
          kind: "refrigerator",
          label: "Fridge 36",
          leftIn: 90,
          widthIn: 36,
          heightIn: 70,
        }),
        item({
          kind: "wall_cabinet",
          label: "Fridge bridge",
          leftIn: 90,
          widthIn: 36,
          heightIn: 20,
          bottomIn: 70,
        }),
        item({
          kind: "wall_cabinet",
          label: "wall-cabinet-filler",
          leftIn: 84,
          widthIn: 6,
          heightIn: 30,
          bottomIn: 54,
        }),
        item({ kind: "wall_cabinet", label: "W24", leftIn: 0, widthIn: 24 }),
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });
    const bridge = byLabel(result.items, "Fridge bridge");
    expect([12, 15, 18]).toContain(bridge.heightIn);
    expect(bridge.heightIn).not.toBe(20);
    expect(result.items.some((entry) => entry.kind === "wall_cabinet" && (entry.widthIn ?? 0) < 9)).toBe(
      false,
    );
    const phantom = result.items.find((entry) => entry.label === "wall-cabinet-filler");
    if (phantom) {
      expect(phantom.kind === "wall_filler" || (phantom.widthIn ?? 0) >= 9).toBe(true);
    }
    expect(bridge.heightIn).toBeGreaterThanOrEqual(12);
  });

  it("cross-checks a catalog base against a drifted overlapping upper", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B30", leftIn: 0, widthIn: 30 }),
        item({
          kind: "wall_cabinet",
          label: "W30-drift",
          leftIn: 1.5,
          widthIn: 28,
          heightIn: 30,
          bottomIn: 54,
        }),
      ],
      wallLengthIn: 96,
      wallHeightIn: 96,
    });
    const upper = result.items.find((entry) => entry.kind === "wall_cabinet" && entry.label === "W30-drift");
    expect(upper?.widthIn).toBe(30);
    expect(upper?.leftIn).toBe(0);
  });

  it("expands a 110 in photo underestimate toward the 144 in L-kitchen run", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "B24", leftIn: 0, widthIn: 24 }),
        item({ kind: "range", label: "Range 30", leftIn: 24, widthIn: 30 }),
        item({
          kind: "microwave",
          label: "MW 30",
          leftIn: 24,
          widthIn: 30,
          heightIn: 16,
          bottomIn: 54,
        }),
        item({ kind: "base_cabinet", label: "B36", leftIn: 54, widthIn: 36 }),
        item({ kind: "dishwasher", label: "DW 24", leftIn: 90, widthIn: 24 }),
        item({
          kind: "refrigerator",
          label: "Fridge 36",
          leftIn: 114,
          widthIn: 36,
          heightIn: 70,
          aiLeftIn: 114,
          aiWidthIn: 36,
        }),
      ],
      wallLengthIn: 110,
      wallHeightIn: 96,
      tapeConfirmed: false,
    });
    expect(result.wallLengthIn).toBeGreaterThanOrEqual(144);
    expect(result.items.find((entry) => entry.kind === "range")?.widthIn).toBe(30);
    expect(result.items.find((entry) => entry.kind === "dishwasher")?.widthIn).toBe(24);
  });

  it("adds the 24 in L-corner return when a 120 in visible run meets a 90° wall", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "range", label: "Range 30", leftIn: 0, widthIn: 30 }),
        item({ kind: "base_cabinet", label: "B36", leftIn: 30, widthIn: 36 }),
        item({ kind: "dishwasher", label: "DW 24", leftIn: 66, widthIn: 24 }),
        item({ kind: "base_cabinet", label: "B30", leftIn: 90, widthIn: 30 }),
      ],
      wallLengthIn: 120,
      wallHeightIn: 96,
      tapeConfirmed: false,
      insideCorner90: true,
    });
    expect(result.wallLengthIn).toBe(144);
    expect(result.items.find((entry) => entry.kind === "range")?.leftIn).toBeGreaterThanOrEqual(24);
  });

  it("does not add another 24 in when a 36 in corner base already spans the 144 in L-wall", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        item({ kind: "base_cabinet", label: "Corner 36", leftIn: 0, widthIn: 36 }),
        item({ kind: "dishwasher", label: "DW 24", leftIn: 36, widthIn: 24 }),
        item({ kind: "base_cabinet", label: "B24", leftIn: 60, widthIn: 24 }),
        item({ kind: "base_cabinet", label: "B36", leftIn: 84, widthIn: 36 }),
        item({ kind: "base_cabinet", label: "B24b", leftIn: 120, widthIn: 24 }),
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
      tapeConfirmed: false,
      insideCorner90: true,
    });
    expect(result.wallLengthIn).toBe(144);
    expect(result.items.find((entry) => entry.label === "Corner 36")?.leftIn).toBe(0);
  });
});

describe("Tom 144 in Right wall upper-cabinet merge guard", () => {
  const bases = [
    item({ kind: "base_cabinet", label: "ERB36", leftIn: 0, widthIn: 36 }),
    item({ kind: "base_cabinet", label: "3DB24", leftIn: 36, widthIn: 24 }),
    item({ kind: "range", label: "RANGE-30", leftIn: 60, widthIn: 30 }),
    item({
      kind: "microwave",
      label: "MW-30",
      leftIn: 60,
      widthIn: 30,
      heightIn: 16,
      bottomIn: 54,
    }),
    item({ kind: "base_cabinet", label: "B15", leftIn: 90, widthIn: 15 }),
    item({ kind: "refrigerator", label: "FRIDGE-36", leftIn: 108, widthIn: 36, heightIn: 70 }),
  ];

  const remainingUppers = [
    item({
      kind: "wall_cabinet",
      label: "W2430",
      leftIn: 36,
      widthIn: 24,
      heightIn: 30,
      fronts: [
        front({ kind: "door", label: "W24 left", widthIn: 12 }),
        front({ kind: "door", label: "W24 right", widthIn: 12 }),
      ],
    }),
    item({
      kind: "wall_cabinet",
      label: "W3012",
      leftIn: 60,
      widthIn: 30,
      heightIn: 12,
      bottomIn: 70,
    }),
    item({ kind: "wall_cabinet", label: "W1230-right", leftIn: 90, widthIn: 12, heightIn: 30 }),
    item({ kind: "wall_filler", label: "upper-filler", leftIn: 102, widthIn: 6, heightIn: 30 }),
    item({
      kind: "wall_cabinet",
      label: "W361224",
      leftIn: 108,
      widthIn: 36,
      heightIn: 12,
      bottomIn: 70,
    }),
  ];

  function upperCabinets(items: FlipPreparedItem[]): FlipPreparedItem[] {
    return items
      .filter((entry) => entry.kind === "wall_cabinet")
      .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  }

  it("never merges a detected 24 in corner upper and 12 in wall cabinet into one 36 in upper", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        ...bases,
        item({
          kind: "wall_cabinet",
          label: "DCW2430",
          leftIn: 0,
          widthIn: 24,
          heightIn: 30,
          fronts: [front({ kind: "door", label: "DCW door", widthIn: 24 })],
        }),
        item({
          kind: "wall_cabinet",
          label: "W1230",
          leftIn: 24,
          widthIn: 12,
          heightIn: 30,
          fronts: [front({ kind: "door", label: "W12 door", widthIn: 12 })],
        }),
        ...remainingUppers,
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });

    const dcw = byLabel(result.items, "DCW2430");
    const narrow = byLabel(result.items, "W1230");
    expect(dcw.widthIn).toBe(24);
    expect(dcw.leftIn).toBe(0);
    expect(narrow.widthIn).toBe(12);
    expect(narrow.leftIn).toBe(24);
    expect(
      result.items.some(
        (entry) =>
          entry.kind === "wall_cabinet" &&
          (entry.widthIn ?? 0) >= 35 &&
          (entry.leftIn ?? 0) < 2 &&
          (entry.heightIn ?? 0) >= 24,
      ),
    ).toBe(false);
    expect(byLabel(result.items, "W2430").leftIn).toBe(36);
    expect(byLabel(result.items, "ERB36").widthIn).toBe(36);
    expect(byLabel(result.items, "3DB24").widthIn).toBe(24);
    expect(byLabel(result.items, "RANGE-30").widthIn).toBe(30);
    expect(byLabel(result.items, "B15").widthIn).toBe(15);
    expect(byLabel(result.items, "FRIDGE-36").widthIn).toBe(36);
    expect(result.wallLengthIn).toBe(144);
  });

  it("inserts a separate 12 in upper when a 24 in corner cabinet ends at 24 in and W2430 starts at 36 in", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        ...bases,
        item({
          kind: "wall_cabinet",
          label: "DCW2430",
          leftIn: 0,
          widthIn: 24,
          heightIn: 30,
          fronts: [front({ kind: "door", label: "DCW door", widthIn: 24 })],
        }),
        ...remainingUppers,
      ],
      wallLengthIn: 144,
      wallHeightIn: 96,
    });

    const dcw = byLabel(result.items, "DCW2430");
    expect(dcw.widthIn).toBe(24);
    expect(dcw.leftIn).toBe(0);
    expect((dcw.leftIn ?? 0) + (dcw.widthIn ?? 0)).toBe(24);

    const restored = upperCabinets(result.items).find(
      (entry) =>
        entry.label !== "DCW2430" &&
        Math.abs((entry.leftIn ?? 0) - 24) <= 0.5 &&
        Math.abs((entry.widthIn ?? 0) - 12) <= 1,
    );
    expect(restored).toBeTruthy();
    expect(restored!.heightIn).toBe(30);
    expect(byLabel(result.items, "W2430").leftIn).toBe(36);
    expect(byLabel(result.items, "W2430").widthIn).toBe(24);
    expect(
      result.items.some(
        (entry) =>
          entry.kind === "wall_cabinet" &&
          (entry.widthIn ?? 0) >= 35 &&
          (entry.leftIn ?? 0) < 2 &&
          (entry.heightIn ?? 0) >= 24,
      ),
    ).toBe(false);
  });
});
