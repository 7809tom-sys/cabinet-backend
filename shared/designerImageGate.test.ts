import { describe, expect, it } from "vitest";
import { filterDesignerImageRows, hasDesignerImage } from "./designerImageGate";

describe("designer image gate", () => {
  it("treats a missing, empty, or blank image as unavailable", () => {
    expect(hasDesignerImage(null)).toBe(false);
    expect(hasDesignerImage(undefined)).toBe(false);
    expect(hasDesignerImage("")).toBe(false);
    expect(hasDesignerImage("   ")).toBe(false);
  });

  it("accepts anything that is actually a path", () => {
    expect(hasDesignerImage("/manus-storage/abc.webp")).toBe(true);
    expect(hasDesignerImage("https://cdn.example.com/b24.png")).toBe(true);
    expect(hasDesignerImage(" abc.jpg ")).toBe(true);
  });

  it("drops the rows without an image and keeps the order of the rest", () => {
    const rows = [
      { id: 1, catalogImageUrl: "/a.png" },
      { id: 2, catalogImageUrl: null },
      { id: 3, catalogImageUrl: "" },
      { id: 4, catalogImageUrl: "/d.png" },
    ];
    expect(filterDesignerImageRows(rows).map((r) => r.id)).toEqual([1, 4]);
  });

  it("handles a row that has no image field at all", () => {
    const rows: Array<{ id: number; catalogImageUrl?: string | null }> = [{ id: 1 }, { id: 2, catalogImageUrl: "/b.png" }];
    expect(filterDesignerImageRows(rows).map((r) => r.id)).toEqual([2]);
  });

  it("does not mutate the input", () => {
    const rows = [{ catalogImageUrl: null }, { catalogImageUrl: "/x.png" }];
    filterDesignerImageRows(rows);
    expect(rows).toHaveLength(2);
  });
});
