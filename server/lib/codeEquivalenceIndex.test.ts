import { describe, expect, it } from "vitest";
import { CodeEquivalenceGroups, normalizedEquivalenceCode, type CodeAliasLink } from "../../shared/codeEquivalence";

/** Small repeatable generator, so a failure can be reproduced. */
function random(seed: number) {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
}

function catalog(size: number, seed: number) {
  const next = random(seed);
  const families = ["B", "W", "SB", "DB", "BT0", "BT", "ER-", "BER", "W P ", "-"];
  const code = () => `${families[Math.floor(next() * families.length)]}${Math.floor(next() * size)}`;
  const codes = Array.from({ length: size }, code).concat(["", "--", "BT09", "BT9"]);
  const links: CodeAliasLink[] = Array.from({ length: Math.floor(size / 2) }, () => ({ aliasCode: code(), masterCode: code() }));
  return { codes, groups: new CodeEquivalenceGroups().addLinks(links) };
}

describe("code equivalence index", () => {
  it("gives two codes the same id exactly when they are in the same group", () => {
    const { codes, groups } = catalog(250, 7);
    for (const a of codes) {
      for (const b of codes) {
        const ida = groups.groupId(a);
        expect(ida != null && ida === groups.groupId(b), `${a} / ${b}`).toBe(groups.sameGroup(a, b));
      }
    }
  });

  it("lists the same members as comparing against every code", () => {
    const { codes, groups } = catalog(250, 11);
    const keys = Array.from(new Set(groups.allGroups().flat().map(normalizedEquivalenceCode))).filter(Boolean);
    for (const code of codes) {
      const key = normalizedEquivalenceCode(code);
      const expected = key ? Array.from(new Set([key, ...keys.filter((other) => groups.sameGroup(code, other))])).sort() : [];
      expect(groups.groupKeys(code)).toEqual(expected);
    }
  });

  it("sees links added after the first read, and callers cannot change the index", () => {
    const groups = new CodeEquivalenceGroups().link("ERB36", "BER36");
    groups.groupKeys("ERB36").push("X");
    expect(groups.groupKeys("BER36")).toEqual(["BER36", "ERB36"]);
    groups.link("BER36", "EZR36");
    expect(groups.groupKeys("ERB36")).toEqual(["BER36", "ERB36", "EZR36"]);
  });
});
