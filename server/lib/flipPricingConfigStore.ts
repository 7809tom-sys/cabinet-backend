/**
 * Persist Flip pricing config without a schema migration.
 *
 * `flip_feature_settings` only stores the Off/Test/On switches, so the
 * admin-editable margin, supplier, and Innovation (Eagle) reface material
 * rates live in a private JSON object under the existing flip-my-kitchen
 * prefix. Missing storage or a missing object falls back to the shared
 * defaults. Older saved JSON without `refaceMaterials` is normalized onto
 * the seeded catalog.
 */
import {
  FLIP_DEFAULT_PRICING_CONFIG,
  normalizeFlipPricingConfig,
  type FlipPricingConfig,
} from "../../shared/flipPricingConfig";
import { storageFetchObject, storageUploadExact } from "../storage";

export const FLIP_PRICING_CONFIG_STORAGE_KEY = "flip-my-kitchen/pricing-config.json";

export async function loadFlipPricingConfig(): Promise<FlipPricingConfig> {
  try {
    const response = await storageFetchObject(FLIP_PRICING_CONFIG_STORAGE_KEY);
    if (response.ok) {
      const parsed = JSON.parse(await response.text()) as Partial<FlipPricingConfig>;
      return normalizeFlipPricingConfig(parsed);
    }
  } catch {
    // Storage may be unconfigured in local/unit environments.
  }
  return { ...FLIP_DEFAULT_PRICING_CONFIG };
}

export async function saveFlipPricingConfig(
  input: Partial<FlipPricingConfig>,
): Promise<FlipPricingConfig> {
  const current = await loadFlipPricingConfig();
  const next = normalizeFlipPricingConfig({ ...current, ...input });
  await storageUploadExact(
    FLIP_PRICING_CONFIG_STORAGE_KEY,
    JSON.stringify(next),
    "application/json",
    { upsert: true },
  );
  return next;
}
