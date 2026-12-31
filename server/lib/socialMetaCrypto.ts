import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ENV } from "../_core/env";

/** AES-256-GCM envelope for the Facebook app secret and page tokens. Same scheme as googleReviewsCrypto. */
const PREFIX = "cabinetdealz:social-meta:v1:";

function encryptionKey(): Buffer {
  if (!ENV.cookieSecret) throw new Error("Server encryption key is unavailable");
  return createHash("sha256").update(`${ENV.cookieSecret}:${PREFIX}`).digest();
}

export function sealSocialSecret(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
}

export function openSocialSecret(value: string): string {
  const [iv, tag, body] = value.startsWith(PREFIX) ? value.slice(PREFIX.length).split(".") : [];
  if (!iv || !tag || !body) throw new Error("Saved social secret is malformed");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}
