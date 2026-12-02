import { beforeEach, describe, expect, it } from "vitest";
import { getTableName } from "drizzle-orm";
import {
  doorAuditBuilderColumnsAvailable,
  renderConstructionInput,
  resetDoorAuditBuilderColumnsCache,
  saveVersionRenderConstruction,
  withDoorAuditBuilderColumns,
  writeApprovedAuditBuilder,
} from "./doorAuditBuilderColumns";

/** One door style row and its versions, in memory. Conditions are ignored: one style, ids by call. */
function fakeDb(columns: number) {
  const styles = new Map<number, Record<string, unknown>>([[600004, { id: 600004, approvedOverallScore: null, approvedRenderConstruction: null }]]);
  const versions = new Map<number, Record<string, unknown>>([[780022, { id: 780022, renderConstruction: null }]]);
  const writes: Array<{ table: string; values: Record<string, unknown> }> = [];
  let versionTarget = 780022;
  const db = {
    writes,
    styles,
    versions,
    target(id: number) { versionTarget = id; if (!versions.has(id)) versions.set(id, { id, renderConstruction: null }); },
    execute: async () => [[{ columnCount: columns }]],
    select: () => ({
      from: (table: never) => {
        const name = getTableName(table);
        const rows = () => (name === "door_styles" ? [...styles.values()] : [versions.get(versionTarget)!]);
        const chain = { where: () => Object.assign(Promise.resolve(rows()), { limit: async () => rows() }) };
        return chain;
      },
    }),
    update: (table: never) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          const name = getTableName(table);
          writes.push({ table: name, values });
          if (name === "door_styles") Object.assign(styles.get(600004)!, values);
          else Object.assign(versions.get(versionTarget)!, values);
        },
      }),
    }),
  };
  return db;
}

const SNAPSHOT = {
  version: 1,
  styleId: 600004,
  finishHex: "#e9d3ab",
  stainedWood: false,
  samplePhotoUrl: "https://static.wixstatic.com/media/036bd4_464438d9cdcb4c43987f5837e14e1159~mv2.png",
  profile: { doorStyle: "Shaker", panelConstruction: "flat", drawerFrontType: "slab", finishSheen: "satin" },
  construction: { kind: "shaker", framed: true, widthIn: 18, heightIn: 30, thicknessIn: 0.75, railIn: 2.75, stileIn: 2.75, bevelWidthIn: null, bevelDepthIn: null },
  descriptionSpec: { framePresent: true, railWidthIn: 3, stileWidthIn: 3, panel: "recessed-flat", insideEdgeProfile: "cope-and-stick", drawerFrontType: null, colorHex: null, finishSheen: null, finish: null, statedDrawerRailIn: null },
};

beforeEach(() => resetDoorAuditBuilderColumnsCache());

describe("score-gated audit builder columns (0307)", () => {
  it("round-trips: submit saves the snapshot on the version, Approve copies score + snapshot onto the style, the list returns them", async () => {
    const db = fakeDb(3);
    expect(await saveVersionRenderConstruction(db as never, 780022, SNAPSHOT)).toBe(true);
    expect(db.versions.get(780022)!.renderConstruction).toEqual(SNAPSHOT);
    const approved = await writeApprovedAuditBuilder(db as never, 600004, { id: 780022, overallScore: 10 });
    expect(approved).toEqual({ applied: true, values: { approvedOverallScore: 10, approvedRenderConstruction: SNAPSHOT } });
    const [row] = await withDoorAuditBuilderColumns(db as never, [{ id: 600004, ourName: "Versa Shaker" }]);
    expect(row).toEqual({ id: 600004, ourName: "Versa Shaker", approvedOverallScore: 10, approvedRenderConstruction: SNAPSHOT });
    // JSON string from the driver reads back the same.
    db.styles.get(600004)!.approvedRenderConstruction = JSON.stringify(SNAPSHOT);
    expect((await withDoorAuditBuilderColumns(db as never, [{ id: 600004 }]))[0]!.approvedRenderConstruction).toEqual(SNAPSHOT);
  });

  it("revoke clears both; an approval at 3 (Palermo) copies 3", async () => {
    const db = fakeDb(3);
    await saveVersionRenderConstruction(db as never, 780022, SNAPSHOT);
    await writeApprovedAuditBuilder(db as never, 600004, { id: 780022, overallScore: 10 });
    await writeApprovedAuditBuilder(db as never, 600004, null);
    expect(db.styles.get(600004)).toMatchObject({ approvedOverallScore: null, approvedRenderConstruction: null });
    db.target(630004);
    await writeApprovedAuditBuilder(db as never, 600004, { id: 630004, overallScore: 3 });
    expect(db.styles.get(600004)).toMatchObject({ approvedOverallScore: 3, approvedRenderConstruction: null });
  });

  it("before 0307 runs nothing is written and every row reads as not scored", async () => {
    const db = fakeDb(0);
    expect(await doorAuditBuilderColumnsAvailable(db as never)).toBe(false);
    expect(await saveVersionRenderConstruction(db as never, 780022, SNAPSHOT)).toBe(false);
    expect((await writeApprovedAuditBuilder(db as never, 600004, { id: 780022, overallScore: 10 })).applied).toBe(false);
    expect(db.writes).toEqual([]);
    expect(await withDoorAuditBuilderColumns(db as never, [{ id: 1 }])).toEqual([{ id: 1, approvedOverallScore: null, approvedRenderConstruction: null }]);
  });

  it("the submit input accepts a snapshot and rejects junk", () => {
    expect(renderConstructionInput.safeParse(SNAPSHOT).success).toBe(true);
    expect(renderConstructionInput.safeParse(undefined).success).toBe(true);
    expect(renderConstructionInput.safeParse({ nope: true }).success).toBe(false);
    expect(renderConstructionInput.safeParse({ version: 1, pad: "x".repeat(20_000) }).success).toBe(false);
  });
});
