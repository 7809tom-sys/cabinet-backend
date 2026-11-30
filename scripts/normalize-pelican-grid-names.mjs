#!/usr/bin/env node
/**
 * Name every Pelican bottom grid exactly like the sink model it fits.
 *
 * Tom, Nov 30 2026: "the name of the matching bottom grid is the exact same as
 * the sink model #" — the grid row and the sink row share the model number, so
 * the grid's NAME carries the model, not prose. Pelican's own seed names them
 * "<MODEL> Bottom Grid"; this rewrites the name to "<MODEL>" and leaves the
 * product code, price, image and category untouched.
 *
 * Dry run by default:
 *   node scripts/normalize-pelican-grid-names.mjs
 * Write:
 *   node scripts/normalize-pelican-grid-names.mjs --write
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const SEED = resolve(import.meta.dirname, "..", "pelican_import", "pelican_seed.json");
const GRID_NAME = /\s+bottom\s+grid\s*$/i;

/** Model a grid row is named after, or null when the row is not a grid. */
export function gridModelFromName(name) {
  const text = String(name ?? "").trim();
  if (!GRID_NAME.test(text)) return null;
  const model = text.replace(GRID_NAME, "").trim();
  return model.length > 0 ? model : null;
}

export function normalizeGridNames(products) {
  const changes = [];
  const next = products.map((product) => {
    const model = gridModelFromName(product?.name);
    if (!model || product.name === model) return product;
    changes.push({ code: product.pelicanCode ?? null, from: product.name, to: model });
    return { ...product, name: model };
  });
  return { products: next, changes };
}

function main() {
  const raw = JSON.parse(readFileSync(SEED, "utf8"));
  const isArray = Array.isArray(raw);
  const products = isArray ? raw : Array.isArray(raw.products) ? raw.products : null;
  if (!products) {
    console.error("The seed has no product array; nothing changed.");
    process.exitCode = 1;
    return;
  }
  const { products: next, changes } = normalizeGridNames(products);
  for (const change of changes.slice(0, 20)) console.log(`${change.code}: "${change.from}" -> "${change.to}"`);
  console.log(`${changes.length} bottom grid name(s) ${process.argv.includes("--write") ? "written" : "to change"}.`);
  if (!process.argv.includes("--write") || changes.length === 0) return;
  const out = isArray ? next : { ...raw, products: next };
  writeFileSync(SEED, JSON.stringify(out), "utf8");
  console.log(`Wrote ${SEED}`);
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("normalize-pelican-grid-names.mjs")) {
  main();
}
