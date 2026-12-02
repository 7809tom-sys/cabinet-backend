/**
 * Staff-entered Pelican sink measurements.
 *
 * The 3D Designer draws a sink only when `verifiedPelicanSinkProfile` returns a
 * measured profile. Those profiles are hardcoded. A saved row overrides the
 * dimension fields on that profile, or supplies a profile when none was
 * published, so the Designer and the backend readiness gate read the same numbers.
 *
 * Copied to cabinet-backend `client/src/lib/pelicanSinkMeasurements.ts`.
 * Keep the two copies identical.
 */

export const PELICAN_SINK_MEASUREMENT_MAX_IN = 200;

export const PELICAN_SINK_MEASUREMENT_KEYS = [
  "exteriorWidthIn",
  "exteriorDepthIn",
  "exteriorHeightIn",
  "minimumCabinetWidthIn",
  "bowlCount",
  "bowlWidthIn",
  "bowlDepthIn",
  "bowlHeightIn",
  "bowl2WidthIn",
  "bowl2DepthIn",
  "bowl2HeightIn",
] as const;

export type PelicanSinkMeasurementKey = (typeof PELICAN_SINK_MEASUREMENT_KEYS)[number];

export type PelicanSinkBowl = {
  widthIn: number;
  depthIn: number;
  heightIn: number;
};

export type PelicanSinkMeasurements = {
  exteriorWidthIn: number;
  exteriorDepthIn: number;
  exteriorHeightIn: number;
  minimumCabinetWidthIn: number;
  bowlCount: 1 | 2;
  bowls: readonly [PelicanSinkBowl] | readonly [PelicanSinkBowl, PelicanSinkBowl];
};

/** Columns on `pelican_products`, as returned by the API (decimals arrive as strings). */
export type PelicanSinkMeasurementInput = {
  exteriorWidthIn?: number | string | null;
  exteriorDepthIn?: number | string | null;
  exteriorHeightIn?: number | string | null;
  minimumCabinetWidthIn?: number | string | null;
  bowlCount?: number | string | null;
  bowlWidthIn?: number | string | null;
  bowlDepthIn?: number | string | null;
  bowlHeightIn?: number | string | null;
  bowl2WidthIn?: number | string | null;
  bowl2DepthIn?: number | string | null;
  bowl2HeightIn?: number | string | null;
};

export type PelicanSinkMeasurementDraft = {
  exteriorWidthIn: string;
  exteriorDepthIn: string;
  exteriorHeightIn: string;
  minimumCabinetWidthIn: string;
  bowlCount: 1 | 2;
  bowlWidthIn: string;
  bowlDepthIn: string;
  bowlHeightIn: string;
  bowl2WidthIn: string;
  bowl2DepthIn: string;
  bowl2HeightIn: string;
};

type SinkProfileCore = {
  id: string;
  pelicanCode: string;
  name: string;
  installation: "apron-front-undermount" | "undermount";
  sinkType: "farmhouse" | "single";
  apronFront: boolean;
  exteriorWidthIn: number;
  exteriorDepthIn: number;
  exteriorHeightIn: number;
  bowlWidthIn: number;
  bowlDepthIn: number;
  bowlHeightIn: number;
  bowlCount?: 1 | 2;
  bowlWidthsIn?: readonly [number, number];
  bowlDepthsIn?: readonly [number, number];
  bowlHeightsIn?: readonly [number, number];
  minimumCabinetWidthIn: number;
  specificationUrl: string;
};

function blank(value: unknown): boolean {
  return value == null || (typeof value === "string" && value.trim() === "");
}

/** A positive inch value rounded to thousandths, or null when the field is empty or not a number. */
export function parseInches(value: unknown): number | null {
  if (blank(value)) return null;
  const parsed = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 1000) / 1000;
}

export function formatInches(value: unknown): string {
  const parsed = parseInches(value);
  return parsed == null ? "" : String(parsed);
}

export function emptyPelicanSinkMeasurementDraft(): PelicanSinkMeasurementDraft {
  return {
    exteriorWidthIn: "",
    exteriorDepthIn: "",
    exteriorHeightIn: "",
    minimumCabinetWidthIn: "",
    bowlCount: 1,
    bowlWidthIn: "",
    bowlDepthIn: "",
    bowlHeightIn: "",
    bowl2WidthIn: "",
    bowl2DepthIn: "",
    bowl2HeightIn: "",
  };
}

export function pelicanSinkMeasurementFields(source: object | null | undefined): PelicanSinkMeasurementInput {
  const row = (source ?? {}) as Record<string, unknown>;
  const fields: PelicanSinkMeasurementInput = {};
  for (const key of PELICAN_SINK_MEASUREMENT_KEYS) {
    const value = row[key];
    if (typeof value === "number" || typeof value === "string" || value == null) {
      fields[key] = (value ?? null) as never;
    }
  }
  return fields;
}

function positiveInches(value: number | null, label: string): string | null {
  if (value == null) return `${label} is required.`;
  if (!(value > 0)) return `${label} must be a positive number of inches.`;
  if (value > PELICAN_SINK_MEASUREMENT_MAX_IN) return `${label} must be ${PELICAN_SINK_MEASUREMENT_MAX_IN} inches or less.`;
  return null;
}

function readBowl(
  width: string,
  depth: string,
  height: string,
  label: string,
): { ok: true; value: PelicanSinkBowl } | { ok: false; message: string } {
  const widthIn = parseInches(width);
  const depthIn = parseInches(depth);
  const heightIn = parseInches(height);
  for (const [value, axis] of [[widthIn, "width"], [depthIn, "depth"], [heightIn, "height"]] as const) {
    const message = positiveInches(value, `${label} ${axis}`);
    if (message) return { ok: false, message };
  }
  return { ok: true, value: { widthIn: widthIn!, depthIn: depthIn!, heightIn: heightIn! } };
}

function bowlFits(bowl: PelicanSinkBowl, overall: { widthIn: number; depthIn: number; heightIn: number }, label: string): string | null {
  if (bowl.widthIn > overall.widthIn) return `${label} width cannot be larger than the overall width.`;
  if (bowl.depthIn > overall.depthIn) return `${label} depth cannot be larger than the overall depth.`;
  if (bowl.heightIn > overall.heightIn) return `${label} height cannot be larger than the overall height.`;
  return null;
}

/** Inches, positive numbers, and each bowl no larger than the overall sink. Doubles get their own bowl. */
export function validatePelicanSinkMeasurementDraft(
  draft: PelicanSinkMeasurementDraft,
): { ok: true; value: PelicanSinkMeasurements } | { ok: false; message: string } {
  const exteriorWidthIn = parseInches(draft.exteriorWidthIn);
  const exteriorDepthIn = parseInches(draft.exteriorDepthIn);
  const exteriorHeightIn = parseInches(draft.exteriorHeightIn);
  const minimumCabinetWidthIn = parseInches(draft.minimumCabinetWidthIn);
  for (const [value, label] of [
    [exteriorWidthIn, "Overall width"],
    [exteriorDepthIn, "Overall depth"],
    [exteriorHeightIn, "Overall height"],
    [minimumCabinetWidthIn, "Minimum cabinet width"],
  ] as const) {
    const message = positiveInches(value, label);
    if (message) return { ok: false, message };
  }
  const first = readBowl(draft.bowlWidthIn, draft.bowlDepthIn, draft.bowlHeightIn, draft.bowlCount === 2 ? "Bowl 1" : "Bowl size");
  if (!first.ok) return first;
  const bowls: PelicanSinkBowl[] = [first.value];
  if (draft.bowlCount === 2) {
    const second = readBowl(draft.bowl2WidthIn, draft.bowl2DepthIn, draft.bowl2HeightIn, "Bowl 2");
    if (!second.ok) return second;
    bowls.push(second.value);
  }
  const overall = { widthIn: exteriorWidthIn!, depthIn: exteriorDepthIn!, heightIn: exteriorHeightIn! };
  const firstFit = bowlFits(bowls[0]!, overall, draft.bowlCount === 2 ? "Bowl 1" : "Bowl size");
  if (firstFit) return { ok: false, message: firstFit };
  if (bowls[1]) {
    const secondFit = bowlFits(bowls[1], overall, "Bowl 2");
    if (secondFit) return { ok: false, message: secondFit };
    if (bowls[0]!.widthIn + bowls[1].widthIn > overall.widthIn + 0.0005) {
      return { ok: false, message: "The two bowl widths together cannot be larger than the overall width." };
    }
  }
  return {
    ok: true,
    value: {
      exteriorWidthIn: exteriorWidthIn!,
      exteriorDepthIn: exteriorDepthIn!,
      exteriorHeightIn: exteriorHeightIn!,
      minimumCabinetWidthIn: minimumCabinetWidthIn!,
      bowlCount: draft.bowlCount === 2 ? 2 : 1,
      bowls: bowls as PelicanSinkMeasurements["bowls"],
    },
  };
}

/** A complete, valid stored row. Incomplete or out-of-range values are ignored so a bad save cannot erase a published profile. */
export function readPelicanSinkMeasurements(input: PelicanSinkMeasurementInput | null | undefined): PelicanSinkMeasurements | null {
  if (!input) return null;
  const any = PELICAN_SINK_MEASUREMENT_KEYS.some((key) => !blank(input[key]));
  if (!any) return null;
  const secondBowl = !blank(input.bowl2WidthIn) || !blank(input.bowl2DepthIn) || !blank(input.bowl2HeightIn) || Number(input.bowlCount) === 2;
  const validated = validatePelicanSinkMeasurementDraft({
    exteriorWidthIn: formatInches(input.exteriorWidthIn),
    exteriorDepthIn: formatInches(input.exteriorDepthIn),
    exteriorHeightIn: formatInches(input.exteriorHeightIn),
    minimumCabinetWidthIn: formatInches(input.minimumCabinetWidthIn),
    bowlCount: secondBowl ? 2 : 1,
    bowlWidthIn: formatInches(input.bowlWidthIn),
    bowlDepthIn: formatInches(input.bowlDepthIn),
    bowlHeightIn: formatInches(input.bowlHeightIn),
    bowl2WidthIn: formatInches(input.bowl2WidthIn),
    bowl2DepthIn: formatInches(input.bowl2DepthIn),
    bowl2HeightIn: formatInches(input.bowl2HeightIn),
  });
  return validated.ok ? validated.value : null;
}

export function pelicanSinkMeasurementPayload(value: PelicanSinkMeasurements): Required<PelicanSinkMeasurementInput> {
  const [first, second] = value.bowls;
  return {
    exteriorWidthIn: value.exteriorWidthIn,
    exteriorDepthIn: value.exteriorDepthIn,
    exteriorHeightIn: value.exteriorHeightIn,
    minimumCabinetWidthIn: value.minimumCabinetWidthIn,
    bowlCount: value.bowlCount,
    bowlWidthIn: first.widthIn,
    bowlDepthIn: first.depthIn,
    bowlHeightIn: first.heightIn,
    bowl2WidthIn: second?.widthIn ?? null,
    bowl2DepthIn: second?.depthIn ?? null,
    bowl2HeightIn: second?.heightIn ?? null,
  };
}

/**
 * Merge a saved measurement row over a published profile.
 * With no complete saved row, the published profile is unchanged.
 * With a complete row and no published profile, the saved inches become the profile the Designer draws.
 */
export function applyPelicanSinkMeasurementOverride<T extends SinkProfileCore>(
  profile: T | null,
  code: string | null | undefined,
  name: string | null | undefined,
  stored: PelicanSinkMeasurementInput | null | undefined,
): T | null {
  const measured = readPelicanSinkMeasurements(stored);
  if (!measured) return profile;
  const exactCode = (code ?? profile?.pelicanCode ?? "").trim();
  if (!exactCode) return profile;
  const farmhouse = profile
    ? profile.sinkType === "farmhouse" || profile.apronFront
    : /farm(?:house)?|apron/i.test(`${exactCode} ${name ?? ""}`);
  const [bowl1, bowl2] = measured.bowls;
  const dimensions = {
    exteriorWidthIn: measured.exteriorWidthIn,
    exteriorDepthIn: measured.exteriorDepthIn,
    exteriorHeightIn: measured.exteriorHeightIn,
    minimumCabinetWidthIn: measured.minimumCabinetWidthIn,
    bowlWidthIn: bowl1.widthIn,
    bowlDepthIn: bowl1.depthIn,
    bowlHeightIn: bowl1.heightIn,
    bowlCount: measured.bowlCount,
  };
  if (profile) {
    const next: T = { ...profile, ...dimensions };
    if (bowl2) {
      next.bowlWidthsIn = [bowl1.widthIn, bowl2.widthIn];
      next.bowlDepthsIn = bowl1.depthIn === bowl2.depthIn ? undefined : [bowl1.depthIn, bowl2.depthIn];
      next.bowlHeightsIn = bowl1.heightIn === bowl2.heightIn ? undefined : [bowl1.heightIn, bowl2.heightIn];
    } else {
      delete next.bowlWidthsIn;
      delete next.bowlDepthsIn;
      delete next.bowlHeightsIn;
    }
    return next;
  }
  const slug = exactCode.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return {
    id: `pelican-measured-${slug}`,
    pelicanCode: exactCode,
    name: (name ?? "").trim() || exactCode,
    installation: farmhouse ? "apron-front-undermount" : "undermount",
    sinkType: farmhouse ? "farmhouse" : "single",
    apronFront: farmhouse,
    specificationUrl: profile?.specificationUrl ?? "",
    ...dimensions,
    ...(bowl2 ? {
      bowlWidthsIn: [bowl1.widthIn, bowl2.widthIn] as const,
      ...(bowl1.depthIn === bowl2.depthIn ? {} : { bowlDepthsIn: [bowl1.depthIn, bowl2.depthIn] as const }),
      ...(bowl1.heightIn === bowl2.heightIn ? {} : { bowlHeightsIn: [bowl1.heightIn, bowl2.heightIn] as const }),
    } : {}),
  } as T;
}
