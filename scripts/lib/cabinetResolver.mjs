/**
 * Shared cabinet-code resolver for distributor import scripts.
 *
 * The uniform nomenclature rule: every distributor code must resolve to ONE
 * master cabinet. An import must never silently create a bare cabinet because
 * its exact text was not found (that is how W-1530 ended up beside W-15-30).
 *
 * Resolution order (first hit wins):
 *   1. exact masterCode
 *   2. sku_master_aliases row (aliasCode -> masterCode)
 *   3. cabinets.altSku1-3
 *   4. dash/space-insensitive key, ONLY when exactly one cabinet (or one alias)
 *      owns that key. Two cabinets sharing a key (e.g. W2430 and W-2430 kept on
 *      purpose) is "ambiguous" and is reported, never guessed.
 *
 * Hits from steps 3-4 return `aliasToFile`, so the caller records the new
 * spelling as an alias and the next import resolves it at step 2.
 *
 * Pure functions (no DB) so they can be unit tested; DB helpers are at the end.
 */

export function canonicalize(code) {
  return String(code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const up = (s) => String(s ?? "").trim().toUpperCase();

export function buildResolver({ cabinets, aliases = [] }) {
  const byExact = new Map();
  const byCanon = new Map();
  const byAlt = new Map();
  for (const c of cabinets) {
    byExact.set(up(c.masterCode), c);
    const key = canonicalize(c.masterCode);
    const list = byCanon.get(key) ?? [];
    list.push(c);
    byCanon.set(key, list);
    for (const alt of [c.altSku1, c.altSku2, c.altSku3]) {
      if (alt && up(alt) !== up(c.masterCode) && !byAlt.has(up(alt))) byAlt.set(up(alt), c);
    }
  }
  const aliasExact = new Map();
  const aliasCanon = new Map();
  for (const a of aliases) {
    const target = byExact.get(up(a.masterCode));
    if (!target) continue;
    aliasExact.set(up(a.aliasCode), target);
    const key = canonicalize(a.aliasCode);
    const list = aliasCanon.get(key) ?? [];
    if (!list.includes(target)) list.push(target);
    aliasCanon.set(key, list);
  }

  /** @returns {{status:"resolved", cabinetId:number, masterCode:string, via:string, aliasToFile:string|null}
   *          | {status:"ambiguous", candidates:string[]}
   *          | {status:"unresolved"}} */
  function resolve(rawCode) {
    const raw = up(rawCode);
    if (!raw) return { status: "unresolved" };
    const hit = (cab, via, file) => ({
      status: "resolved",
      cabinetId: cab.id,
      masterCode: cab.masterCode,
      via,
      aliasToFile: file && up(cab.masterCode) !== raw ? raw : null,
    });

    const exact = byExact.get(raw);
    if (exact) return hit(exact, "exact", false);
    const alias = aliasExact.get(raw);
    if (alias) return hit(alias, "alias", false);
    const alt = byAlt.get(raw);
    if (alt) return hit(alt, "altSku", true);

    const key = canonicalize(raw);
    const cabs = byCanon.get(key) ?? [];
    if (cabs.length === 1) return hit(cabs[0], "canonical", true);
    if (cabs.length > 1) return { status: "ambiguous", candidates: cabs.map((c) => c.masterCode) };
    const viaAlias = aliasCanon.get(key) ?? [];
    if (viaAlias.length === 1) return hit(viaAlias[0], "canonical-alias", true);
    if (viaAlias.length > 1) return { status: "ambiguous", candidates: viaAlias.map((c) => c.masterCode) };
    return { status: "unresolved" };
  }

  return { resolve };
}

// ---------------------------------------------------------------------------
// DB helpers (mysql2 connection)
// ---------------------------------------------------------------------------

export async function loadResolver(conn) {
  const [cabinets] = await conn.query(
    "SELECT id, masterCode, altSku1, altSku2, altSku3 FROM cabinets",
  );
  const [aliases] = await conn.query(
    "SELECT aliasCode, masterCode FROM sku_master_aliases WHERE conflictStatus = 'ok'",
  );
  return buildResolver({ cabinets, aliases });
}

/** Record a new spelling as an alias of its master. Safe to repeat. */
export async function fileAlias(conn, aliasCode, masterCode, source) {
  await conn.query(
    "INSERT IGNORE INTO sku_master_aliases (aliasCode, masterCode, notes, conflictStatus) VALUES (?, ?, ?, 'ok')",
    [aliasCode, masterCode, `Auto-filed by ${source}: same cabinet once punctuation is ignored.`],
  );
}

/**
 * Policy for a code that did not resolve. By default the import SKIPS it and
 * reports it for review. Set ALLOW_NEW_CABINETS=1 to restore the old behaviour
 * of creating a new cabinet record.
 */
export function allowNewCabinets() {
  return process.env.ALLOW_NEW_CABINETS === "1";
}
