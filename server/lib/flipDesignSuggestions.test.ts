import { describe, expect, it } from "vitest";
import { buildFlipWallDetection, type FlipDetectionAiResult } from "./flipWallDetection";
import {
  buildFlipDesignSuggestions,
  type FlipDesignSuggestionItem,
} from "./flipDesignSuggestions";

function item(
  overrides: FlipDesignSuggestionItem & Pick<FlipDesignSuggestionItem, "kind" | "label" | "leftIn" | "widthIn">,
): FlipDesignSuggestionItem {
  const isUpper =
    overrides.kind === "wall_cabinet" ||
    overrides.kind === "wall_filler" ||
    overrides.kind === "microwave";
  return {
    heightIn: overrides.heightIn ?? (isUpper ? 30 : 34.5),
    bottomIn: overrides.bottomIn ?? (isUpper ? 54 : 0),
    notes: overrides.notes ?? null,
    ...overrides,
  };
}

/** Tom's 144" Right elevation: 30" MW/range, W1230 + wall filler over B15, 36" fridge. */
function tomsRightWall(fillerWidthIn: number): FlipDesignSuggestionItem[] {
  const rangeLeft = 78;
  const upperLeft = rangeLeft + 30;
  const fillerLeft = upperLeft + 12;
  const fridgeLeft = fillerLeft + fillerWidthIn;
  return [
    item({ kind: "range", label: "Range", leftIn: rangeLeft, widthIn: 30, heightIn: 36, bottomIn: 0 }),
    item({
      kind: "microwave",
      label: "MW",
      leftIn: rangeLeft,
      widthIn: 30,
      heightIn: 16,
      bottomIn: 54,
    }),
    item({ kind: "wall_cabinet", label: "W1230", leftIn: upperLeft, widthIn: 12 }),
    item({
      kind: "wall_filler",
      label: fillerWidthIn === 4.5 ? '4½" wall filler' : '3" wall filler',
      leftIn: fillerLeft,
      widthIn: fillerWidthIn,
    }),
    item({ kind: "base_cabinet", label: "B15", leftIn: upperLeft, widthIn: 15 }),
    item({
      kind: "refrigerator",
      label: "Fridge",
      leftIn: fridgeLeft,
      widthIn: 36,
      heightIn: 70,
      bottomIn: 0,
    }),
  ];
}

describe("Flip design improvement suggestions", () => {
  it.each([3, 4.5])(
    'suggests replacing W1230 12" + %s" filler over B15 on Tom\'s 144" Right elevation',
    (fillerWidthIn) => {
      const items = tomsRightWall(fillerWidthIn);
      const suggestions = buildFlipDesignSuggestions(items);
      expect(suggestions).toHaveLength(1);
      const suggestion = suggestions[0]!;
      expect(suggestion.kind).toBe("replace_upper_eliminate_filler");
      expect(suggestion.currentItemLabel).toBe("W1230");
      expect(suggestion.currentWidthIn).toBe(12);
      expect(suggestion.suggestedWidthIn).toBe(15);
      expect(suggestion.fillerWidthIn).toBe(fillerWidthIn);
      expect(suggestion.remainingFillerIn).toBe(fillerWidthIn === 3 ? 0 : 1.5);
      expect(suggestion.matchingBaseWidthIn).toBe(15);
      expect(suggestion.matchingBaseLabel).toBe("B15");
      expect(suggestion.leftIn).toBe(108);
      expect(suggestion.title).toBe('Replace 12" wall cabinet with 15" wall cabinet');
      expect(suggestion.summary).toContain('A 15" base cabinet sits directly below.');
      expect(suggestion.summary).toContain("same coverage with fewer pieces");
      if (fillerWidthIn === 3) {
        expect(suggestion.summary).toContain("eliminates the filler");
      } else {
        expect(suggestion.summary).toContain('reduces the filler to 1½"');
      }
      expect(items.find((entry) => entry.label === "W1230")?.widthIn).toBe(12);
    },
  );

  it("emits no suggestion when the upper has no adjacent filler or the filler is under 2.25 in", () => {
    const noFiller = [
      item({ kind: "wall_cabinet", label: "W1230", leftIn: 30, widthIn: 12 }),
      item({ kind: "wall_cabinet", label: "W1830", leftIn: 42, widthIn: 18 }),
      item({ kind: "base_cabinet", label: "B12", leftIn: 30, widthIn: 12 }),
    ];
    expect(buildFlipDesignSuggestions(noFiller)).toEqual([]);

    const thinFiller = [
      item({ kind: "wall_cabinet", label: "W1230", leftIn: 30, widthIn: 12 }),
      item({ kind: "wall_filler", label: " scribe", leftIn: 42, widthIn: 1.5 }),
      item({ kind: "refrigerator", label: "Fridge", leftIn: 43.5, widthIn: 36, heightIn: 70, bottomIn: 0 }),
      item({ kind: "base_cabinet", label: "B15", leftIn: 30, widthIn: 15 }),
    ];
    expect(buildFlipDesignSuggestions(thinFiller)).toEqual([]);
  });

  it('suggests the next +3" catalog step for a 15" upper beside a 3" filler over an 18" base', () => {
    const suggestions = buildFlipDesignSuggestions([
      item({ kind: "wall_cabinet", label: "W1530", leftIn: 24, widthIn: 15 }),
      item({ kind: "wall_filler", label: '3" wall filler', leftIn: 39, widthIn: 3 }),
      item({ kind: "base_cabinet", label: "B18", leftIn: 24, widthIn: 18 }),
      item({ kind: "refrigerator", label: "Fridge", leftIn: 42, widthIn: 36, heightIn: 70, bottomIn: 0 }),
    ]);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      kind: "replace_upper_eliminate_filler",
      currentItemLabel: "W1530",
      currentWidthIn: 15,
      suggestedWidthIn: 18,
      fillerWidthIn: 3,
      remainingFillerIn: 0,
      matchingBaseLabel: "B18",
      matchingBaseWidthIn: 18,
    });
    expect(suggestions[0]!.title).toBe('Replace 15" wall cabinet with 18" wall cabinet');
  });

  it("treats an unboxed gap of at least 2.25 in beside the upper as filler coverage", () => {
    const suggestions = buildFlipDesignSuggestions([
      item({ kind: "range", label: "Range", leftIn: 78, widthIn: 30, heightIn: 36, bottomIn: 0 }),
      item({ kind: "wall_cabinet", label: "W1230", leftIn: 108, widthIn: 12 }),
      item({ kind: "base_cabinet", label: "B15", leftIn: 108, widthIn: 15 }),
      item({
        kind: "refrigerator",
        label: "Fridge",
        leftIn: 123,
        widthIn: 36,
        heightIn: 70,
        bottomIn: 0,
      }),
    ]);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]!.fillerLabel).toBeNull();
    expect(suggestions[0]!.fillerWidthIn).toBe(3);
    expect(suggestions[0]!.suggestedWidthIn).toBe(15);
    expect(suggestions[0]!.matchingBaseWidthIn).toBe(15);
  });

  it("does not rewrite the detected 12 in upper when detection builds suggestions", () => {
    const ai: FlipDetectionAiResult = {
      wall: {
        corners: [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        ceilingHeightIn: 96,
        ceilingConfidence: 1,
        wallConfidence: 0.95,
        notes: [],
        estimatedWallLengthIn: 144,
      },
      items: [
        {
          kind: "range",
          label: "Range",
          bbox: [0.54, 0.62, 0.21, 0.3],
          confidence: 0.95,
          needsInput: false,
          needsInputReason: "",
          fronts: [],
          notes: "",
          leftIn: 78,
          widthIn: 30,
          heightIn: 36,
          bottomIn: 0,
        },
        {
          kind: "microwave",
          label: "MW",
          bbox: [0.54, 0.28, 0.21, 0.16],
          confidence: 0.94,
          needsInput: false,
          needsInputReason: "",
          fronts: [],
          notes: "",
          leftIn: 78,
          widthIn: 30,
          heightIn: 16,
          bottomIn: 54,
        },
        {
          kind: "wall_cabinet",
          label: "W1230",
          bbox: [0.75, 0.2, 0.08, 0.3],
          confidence: 0.93,
          needsInput: false,
          needsInputReason: "",
          fronts: [
            {
              kind: "door",
              label: "Door",
              bbox: [0.75, 0.2, 0.08, 0.3],
              confidence: 0.93,
              needsInput: false,
              needsInputReason: "",
            },
          ],
          notes: "",
          leftIn: 108,
          widthIn: 12,
          heightIn: 30,
          bottomIn: 54,
        },
        {
          kind: "wall_filler",
          label: '3" wall filler',
          bbox: [0.83, 0.2, 0.02, 0.3],
          confidence: 0.9,
          needsInput: false,
          needsInputReason: "",
          fronts: [],
          notes: "",
          leftIn: 120,
          widthIn: 3,
          heightIn: 30,
          bottomIn: 54,
        },
        {
          kind: "base_cabinet",
          label: "B15",
          bbox: [0.75, 0.64, 0.1, 0.28],
          confidence: 0.94,
          needsInput: false,
          needsInputReason: "",
          fronts: [
            {
              kind: "door",
              label: "Door",
              bbox: [0.75, 0.64, 0.1, 0.22],
              confidence: 0.93,
              needsInput: false,
              needsInputReason: "",
            },
          ],
          notes: "",
          leftIn: 108,
          widthIn: 15,
          heightIn: 34.5,
          bottomIn: 0,
        },
        {
          kind: "refrigerator",
          label: "Fridge",
          bbox: [0.85, 0.28, 0.14, 0.64],
          confidence: 0.95,
          needsInput: false,
          needsInputReason: "",
          fronts: [],
          notes: "",
          leftIn: 123,
          widthIn: 36,
          heightIn: 70,
          bottomIn: 0,
        },
      ],
      fiducials: [],
    };

    const layout = buildFlipWallDetection(ai, {
      wallLengthIn: 144,
      suppliedCeilingHeightIn: 96,
      tapeConfirmed: true,
    });
    const upper = layout.items.find((entry) => entry.label === "W1230");
    expect(upper?.widthIn).toBe(12);
    expect(layout.designSuggestions.length).toBeGreaterThanOrEqual(1);
    expect(layout.designSuggestions[0]).toMatchObject({
      kind: "replace_upper_eliminate_filler",
      currentItemLabel: "W1230",
      currentWidthIn: 12,
      suggestedWidthIn: 15,
      matchingBaseWidthIn: 15,
    });
  });
});
