// Rule: a cabinet may only appear in the 3D Designer when it has a catalog
// image. A cabinet with no picture renders as an empty swatch, which customers
// read as "broken" rather than "unavailable", so it is dropped from the palette
// instead of shown.
//
// Additive and read-only: nothing here changes what is stored, only what the
// designer is offered. Admin coverage of missing images already exists through
// catalog.adminListMissingImages.
// No database, no clock — pure predicate.

/**
 * True when a cabinet has a usable catalog image.
 *
 * Treats null, undefined, empty, and whitespace-only values as missing. A
 * relative path such as "/manus-storage/abc.webp" counts as present; only its
 * emptiness matters here, not whether the file still resolves.
 */
export function hasDesignerImage(url: string | null | undefined): boolean {
  return typeof url === "string" && url.trim().length > 0;
}

/** Drop rows without a usable image. Never mutates the input array. */
export function filterDesignerImageRows<T extends { catalogImageUrl?: string | null }>(rows: readonly T[]): T[] {
  return rows.filter((row) => hasDesignerImage(row.catalogImageUrl));
}
