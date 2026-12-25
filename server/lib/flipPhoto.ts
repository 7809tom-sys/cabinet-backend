import sharp from "sharp";

const MAX_EDGE = 2400;
const MAX_INPUT_PIXELS = 80_000_000;

/**
 * Decode, orient, downscale and re-encode a customer wall photo as a clean
 * JPEG. sharp writes no EXIF unless withMetadata() is called, so GPS and other
 * camera metadata never reach the private bucket.
 */
export async function processFlipPhotoBuffer(
  source: Buffer,
): Promise<{ data: Buffer; width: number; height: number }> {
  const result = await sharp(source, { failOn: "error", limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 86 })
    .toBuffer({ resolveWithObject: true });
  const width = result.info.width ?? 0;
  const height = result.info.height ?? 0;
  if (!width || !height) throw new Error("The photo has no readable dimensions.");
  return { data: result.data, width, height };
}
