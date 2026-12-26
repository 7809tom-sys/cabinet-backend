import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  clampFlipRefaceForFeature,
  FLIP_DEFAULT_ROOM_DIMENSION_IN,
  FLIP_WALL_KINDS,
  flipRoomDimensionWalls,
  formatInches,
  parseInchInput,
  persistFlipWallKind,
  resolveFlipAccess,
  resolveFlipDesignerRoom,
  resolveFlipWallKind,
  FLIP_DEFAULT_WALLS,
} from "./flipMyKitchen";

describe("Flip My Kitchen switch access", () => {
  it("hides the feature from everyone while it is Off", () => {
    const owner = resolveFlipAccess({ featureState: "off", refaceState: "off", isOwner: true, isTester: false });
    const shopper = resolveFlipAccess({ featureState: "off", refaceState: "off", isOwner: false, isTester: false });
    expect(owner.canUseFeature).toBe(false);
    expect(shopper.canUseFeature).toBe(false);
  });

  it("shows Test only to the owner and owner-added testers, with the TEST label", () => {
    const owner = resolveFlipAccess({ featureState: "test", refaceState: "off", isOwner: true, isTester: false });
    const tester = resolveFlipAccess({ featureState: "test", refaceState: "off", isOwner: false, isTester: true });
    const stranger = resolveFlipAccess({ featureState: "test", refaceState: "off", isOwner: false, isTester: false });
    expect(owner).toMatchObject({ canUseFeature: true, testLabel: true });
    expect(tester).toMatchObject({ canUseFeature: true, testLabel: true });
    expect(stranger.canUseFeature).toBe(false);
  });

  it("shows On to everyone and keeps Reface behind its own switch", () => {
    const shopper = resolveFlipAccess({ featureState: "on", refaceState: "off", isOwner: false, isTester: false });
    const reface = resolveFlipAccess({ featureState: "on", refaceState: "on", isOwner: false, isTester: false });
    expect(shopper).toMatchObject({ canUseFeature: true, canUseReface: false, testLabel: false });
    expect(reface).toMatchObject({ canUseFeature: true, canUseReface: true, testLabel: false });
  });

  it("never lets Reface be live behind a non-live feature state", () => {
    const invalid = resolveFlipAccess({ featureState: "test", refaceState: "on", isOwner: true, isTester: true });
    expect(invalid.canUseReface).toBe(false);
    const test = resolveFlipAccess({ featureState: "test", refaceState: "test", isOwner: true, isTester: false });
    expect(test.canUseReface).toBe(true);
  });

  it("clamps Reface when the feature is turned down or off", () => {
    expect(clampFlipRefaceForFeature("off", "on")).toBe("off");
    expect(clampFlipRefaceForFeature("test", "on")).toBe("test");
    expect(clampFlipRefaceForFeature("on", "test")).toBe("test");
  });
});

describe("Flip My Kitchen inch entry", () => {
  it.each([
    ["14 1/2", 14.5],
    ["14-1/2", 14.5],
    ["14½", 14.5],
    ["14.5", 14.5],
    ["70", 70],
    ["1/2", 0.5],
    ["5' 10 1/2", 70.5],
    ["5'", 60],
  ])("parses %s", (input, expected) => {
    expect(parseInchInput(input)).toBeCloseTo(expected, 6);
  });

  it.each(["", "abc", "14 1/0", "14 1/2 extra", "5' abc"])("rejects %s", (input) => {
    expect(parseInchInput(input)).toBeNull();
  });

  it("formats common tape fractions", () => {
    expect(formatInches(14.5)).toBe("14 1/2");
    expect(formatInches(70.25)).toBe("70 1/4");
    expect(formatInches(14.999)).toBe("15");
    expect(formatInches(0.125)).toBe("1/8");
  });
});

describe("Flip My Kitchen default wall labels", () => {
  it("creates neutral Wall 1–4 labels so the first uploaded wall is not forced to Back wall", () => {
    expect(FLIP_DEFAULT_WALLS.map((wall) => wall.label)).toEqual(["Wall 1", "Wall 2", "Wall 3", "Wall 4"]);
    expect(FLIP_DEFAULT_WALLS.some((wall) => wall.label === "Back wall")).toBe(false);
  });
});

describe("Flip My Kitchen explicit wall kinds", () => {
  const wallKindInput = z.enum(FLIP_WALL_KINDS);

  it.each(["back", "front", "left", "right", "island", "peninsula", "other"] as const)(
    "accepts %s as a wall kind",
    (kind) => {
      expect(wallKindInput.parse(kind)).toBe(kind);
    },
  );

  it("maps a legacy right wall whose label contains island or peninsula", () => {
    expect(resolveFlipWallKind("right", "Kitchen Island")).toBe("island");
    expect(resolveFlipWallKind("right", "Breakfast peninsula")).toBe("peninsula");
    expect(resolveFlipWallKind("other", "Island")).toBe("island");
    expect(persistFlipWallKind("island")).toBe("other");
    expect(persistFlipWallKind("peninsula")).toBe("other");
    expect(persistFlipWallKind("front")).toBe("front");
  });
});

describe("Flip My Kitchen provisional room outline", () => {
  it("takes width from the back wall and depth from the left or right wall", () => {
    const walls = [
      { id: 1, kind: "back" as const },
      { id: 2, kind: "right" as const },
      { id: 3, kind: "front" as const },
      { id: 4, kind: "left" as const },
    ];
    const { widthWall, depthWall } = flipRoomDimensionWalls(walls);
    expect(widthWall?.id).toBe(1);
    expect(depthWall?.id).toBe(4);
  });

  it("falls back to a second measured wall when the side is missing", () => {
    const { widthWall, depthWall } = flipRoomDimensionWalls([
      { id: 1, kind: "back" as const },
      { id: 2, kind: "other" as const },
    ]);
    expect(widthWall?.id).toBe(1);
    expect(depthWall?.id).toBe(2);
  });
});

describe("Flip My Kitchen designer readiness", () => {
  const fourWalls = [
    { id: 1, kind: "back" as const, lengthIn: 144, photoCount: 1, tapeConfirmed: false },
    { id: 2, kind: "right" as const, lengthIn: null, photoCount: 0, tapeConfirmed: false },
    { id: 3, kind: "front" as const, lengthIn: null, photoCount: 0, tapeConfirmed: false },
    { id: 4, kind: "left" as const, lengthIn: null, photoCount: 0, tapeConfirmed: false },
  ];

  it("bypasses three empty walls without photos in a 4-wall project", () => {
    const room = resolveFlipDesignerRoom(fourWalls);
    expect(room.ok).toBe(true);
    if (!room.ok) throw new Error("Expected designer room resolution to succeed");
    expect(room.photographedWalls.map((wall) => wall.id)).toEqual([1]);
    expect(room.readyWalls.map((wall) => wall.id)).toEqual([1]);
    expect(room.width).toBe(144);
    expect(room.depth).toBe(FLIP_DEFAULT_ROOM_DIMENSION_IN);
    expect(fourWalls).toHaveLength(4);
    expect(fourWalls.filter((wall) => wall.photoCount === 0)).toHaveLength(3);
  });

  it("defaults a missing axis when a photographed side wall still has no length", () => {
    const room = resolveFlipDesignerRoom([
      { id: 1, kind: "back" as const, lengthIn: 150, photoCount: 1 },
      { id: 2, kind: "left" as const, lengthIn: null, photoCount: 1 },
      { id: 3, kind: "right" as const, lengthIn: null, photoCount: 0 },
      { id: 4, kind: "front" as const, lengthIn: null, photoCount: 0 },
    ]);
    expect(room.ok).toBe(true);
    if (!room.ok) throw new Error("Expected designer room resolution to succeed");
    expect(room.photographedWalls.map((wall) => wall.id)).toEqual([1, 2]);
    expect(room.width).toBe(150);
    expect(room.depth).toBe(FLIP_DEFAULT_ROOM_DIMENSION_IN);
  });

  it("does not require tape confirmation when a photographed wall has a length", () => {
    const room = resolveFlipDesignerRoom([
      { id: 1, kind: "back" as const, lengthIn: 132, photoCount: 1, tapeConfirmed: false },
      { id: 2, kind: "left" as const, lengthIn: 96, photoCount: 1, tapeConfirmed: false },
    ]);
    expect(room.ok).toBe(true);
    if (!room.ok) throw new Error("Expected designer room resolution to succeed");
    expect(room.width).toBe(132);
    expect(room.depth).toBe(96);
  });

  it("rejects a project with no photographed walls", () => {
    const room = resolveFlipDesignerRoom(
      fourWalls.map((wall) => ({ ...wall, photoCount: 0, lengthIn: null })),
    );
    expect(room).toEqual({
      ok: false,
      message: "Add a photo for at least one wall before opening the designer.",
    });
  });
});
