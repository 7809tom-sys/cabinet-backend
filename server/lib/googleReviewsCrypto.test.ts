import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-only-encryption-key-for-google-reviews";
});

import {
  decryptGoogleApiKey,
  encryptGoogleApiKey,
  isEncryptedGoogleApiKey,
} from "./googleReviewsCrypto";

describe("Google reviews API key protection", () => {
  it("stores a versioned AES-GCM envelope that never contains the key", () => {
    const key = "AIzaSyD-test-key-that-is-not-real-000000000";
    const encrypted = encryptGoogleApiKey(key);
    expect(encrypted).not.toContain(key);
    expect(isEncryptedGoogleApiKey(encrypted)).toBe(true);
    expect(decryptGoogleApiKey(encrypted)).toBe(key);
  });

  it("refuses legacy plaintext rather than treating it as an encrypted key", () => {
    expect(decryptGoogleApiKey("AIza-plaintext-value")).toBeNull();
    expect(decryptGoogleApiKey(null)).toBeNull();
  });
});
