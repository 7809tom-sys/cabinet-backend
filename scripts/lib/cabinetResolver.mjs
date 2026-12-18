/**
 * One cabinet code lookup for every Multi-Unit Builder path.
 *
 * Cabinet codes reach the platform in several written forms ("W-1530",
 * "W-15-30", "w 1530"). They are the same physical box unless the lookup says
 * otherwise. This module turns every spelling into one catalog master code and
 * never guesses between two different codes: only published master codes,
 * cabinet aliases, master-SKU aliases and two-way code equivalences can link
 * codes.
 *
 * Pure JavaScript so scripts, the API and tests all import the exact same
 * implementation.
 */

/** Uppercase, strip every non-alphanumeric character. */
export function normalizeCabinetCode(code) {
  return String(code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Grouping key used in roll-ups, quote lists and factory SKU maps. */
export function cabinetCodeKey(code) {
  return normalizeCabinetCode(code);
}

function catalogEntries(cabinets) {
  const out = [];
  for (const entry of Array.isArray(cabinets) ? cabinets : []) {
    if (typeof entry === "string") {
      out.push({ id: null, masterCode: entry, description: null, category: null });
    } else if (entry && typeof entry.masterCode === "string") {
      out.push({
        id: entry.id ?? null,
        masterCode: entry.masterCode,
        description: entry.description ?? null,
        category: entry.category ?? null,
      });
    }
  }
  return out;
}

/**
 * Build a resolver from the live cabinet catalog and its alias tables.
 *
 * - `cabinets`: [{ id, masterCode, description, category }]
 * - `cabinetAliases`: [{ cabinetId, alias }] (cabinet_aliases)
 * - `masterAliases`: [{ aliasCode, masterCode }] (sku_master_aliases)
 * - `equivalences`: [{ codeA, codeB }] (cabinet_code_equivalences)
 *
 * Only canonical, non-conflicting links are used.
 */
export function createCabinetResolver(input = {}) {
  const cabinets = catalogEntries(input.cabinets);
  const cabinetAliases = Array.isArray(input.cabinetAliases) ? input.cabinetAliases : [];
  const masterAliases = Array.isArray(input.masterAliases) ? input.masterAliases : [];
  const equivalences = Array.isArray(input.equivalences) ? input.equivalences : [];

  const parent = new Map();
  const rank = new Map();
  const ensure = (key) => {
    if (!key) return;
    if (!parent.has(key)) {
      parent.set(key, key);
      rank.set(key, 0);
    }
  };
  const find = (key) => {
    ensure(key);
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root);
    let cursor = key;
    while (parent.get(cursor) !== cursor) {
      const next = parent.get(cursor);
      parent.set(cursor, root);
      cursor = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ka = cabinetCodeKey(a);
    const kb = cabinetCodeKey(b);
    if (!ka || !kb) return;
    ensure(ka);
    ensure(kb);
    let ra = find(ka);
    let rb = find(kb);
    if (ra === rb) return;
    if ((rank.get(ra) ?? 0) < (rank.get(rb) ?? 0)) [ra, rb] = [rb, ra];
    parent.set(rb, ra);
    if ((rank.get(ra) ?? 0) === (rank.get(rb) ?? 0)) rank.set(ra, (rank.get(ra) ?? 0) + 1);
  };

  const byKey = new Map();
  const idToMaster = new Map();
  for (const cabinet of cabinets) {
    const key = cabinetCodeKey(cabinet.masterCode);
    if (!key) continue;
    ensure(key);
    if (!byKey.has(key)) byKey.set(key, cabinet);
    if (cabinet.id != null) idToMaster.set(cabinet.id, key);
  }

  for (const row of cabinetAliases) {
    const aliasKey = cabinetCodeKey(row?.alias);
    const targetKey = row?.cabinetId != null ? idToMaster.get(row.cabinetId) : cabinetCodeKey(row?.masterCode);
    if (aliasKey && targetKey) union(aliasKey, targetKey);
  }
  for (const row of masterAliases) {
    if (String(row?.conflictStatus ?? "ok").toLowerCase() === "conflict") continue;
    const aliasKey = cabinetCodeKey(row?.aliasCode);
    const targetKey = cabinetCodeKey(row?.masterCode);
    if (aliasKey && targetKey) union(aliasKey, targetKey);
  }
  for (const row of equivalences) {
    if (row?.isActive === false) continue;
    const a = cabinetCodeKey(row?.codeA);
    const b = cabinetCodeKey(row?.codeB);
    if (a && b) union(a, b);
  }

  // Pick one stable display code per connected group. Published master codes
  // win over aliases; the catalog's own order breaks remaining ties.
  const groups = new Map();
  for (const key of parent.keys()) {
    const root = find(key);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(key);
  }
  const canonicalByRoot = new Map();
  for (const [root, keys] of groups) {
    const withCatalog = keys.filter((key) => byKey.has(key));
    const candidates = withCatalog.length > 0 ? withCatalog : keys;
    // Prefer a published master that is not itself a retired alias whenever
    // possible. A real catalog code must be the one that survives.
    const masterKeys = new Set(
      masterAliases
        .map((row) => cabinetCodeKey(row?.masterCode))
        .filter(Boolean),
    );
    const preferred = candidates.filter((key) => !masterKeys.has(key) || !byKey.has(key));
    const pool = preferred.length > 0 ? preferred : candidates;
    const chosen = byKey.has(pool[0]) ? byKey.get(pool[0]) : null;
    canonicalByRoot.set(root, {
      codeKey: pool[0],
      masterCode: chosen?.masterCode ?? pool[0],
      description: chosen?.description ?? null,
      category: chosen?.category ?? null,
      cabinetId: chosen?.id ?? null,
    });
  }

  const resolve = (code) => {
    const raw = String(code ?? "").trim();
    const key = cabinetCodeKey(raw);
    if (!key) return null;
    ensure(key);
    const root = find(key);
    let canonical = canonicalByRoot.get(root);
    if (!canonical) {
      // Every resolved target should be in a group; keep a safe fallback for
      // unusual input built while the resolver was being constructed.
      canonical = { codeKey: key, masterCode: raw, description: null, category: null, cabinetId: null };
    }
    return {
      ...canonical,
      inputCode: raw,
      resolved: Boolean(canonical.cabinetId != null || byKey.has(canonical.codeKey)),
    };
  };

  return {
    resolve,
    resolveCode: (code) => resolve(code)?.masterCode ?? String(code ?? "").trim(),
    resolveKey: (code) => resolve(code)?.codeKey ?? cabinetCodeKey(code),
    has: (code) => Boolean(resolve(code)?.resolved),
  };
}

/** Resolve a code, falling back to a normalized key when no catalog row exists. */
export function resolveCabinetCode(code, resolver) {
  if (resolver && typeof resolver.resolve === "function") {
    return resolver.resolve(code)?.masterCode ?? String(code ?? "").trim();
  }
  return normalizeCabinetCode(code) || String(code ?? "").trim();
}

