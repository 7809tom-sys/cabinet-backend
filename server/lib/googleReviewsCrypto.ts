import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ENV } from "../_core/env";

/**
 * AES-256-GCM envelope for an affiliate's Google API key.
 *
 * The key is derived from the server cookie secret, so no extra environment
 * variable is required. The value is write-only across the API: the browser
 * sends a key once and later reads booleans, never the value.
 *
 * Prefix is versioned so a future algorithm can be introduced without guessing
 * how an old value was encoded.
 */
const PREFIX = "cabinetdealz:google-reviews:v1:";

function encryptionKey(): Buffer {
  if (!ENV.cookieSecret) throw new Error("Server encryption key is unavailable");
  return createHash("sha256")
    .update(`${ENV.cookieSecret}:cabinetdealz:google-reviews:v1`)
    .digest();
}

export function isEncryptedGoogleApiKey(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export function encryptGoogleApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) throw new Error("An API key is required");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptGoogleApiKey(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!isEncryptedGoogleApiKey(value)) return null;
  const [ivValue, tagValue, encryptedValue] = value.slice(PREFIX.length).split(".");
  if (!ivValue || !tagValue || !encryptedValue) throw new Error("Saved Google key is malformed");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivValue, "base64url"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedValue, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
