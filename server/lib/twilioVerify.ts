import { createHash } from "node:crypto";
import { ENV } from "../_core/env";

type TwilioVerificationResponse = {
  sid?: string;
  status?: string;
};

export function normalizePhoneE164(value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  const normalized = trimmed.startsWith("+")
    ? `+${digits}`
    : digits.length === 10
      ? `+1${digits}`
      : `+${digits}`;

  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new Error("Enter a valid mobile number with country code, or a 10-digit U.S./Canada mobile number.");
  }
  return normalized;
}

export function hashPhoneE164(phoneE164: string): string {
  return createHash("sha256").update(phoneE164).digest("hex");
}

/**
 * Twilio accepts two credential shapes for Verify: the account SID + auth token,
 * or an API Key SID + secret. The account pair wins when both are present,
 * because it is the pair operations documents and rotates independently of keys.
 */
export function twilioCredentials(): { username: string; password: string } | null {
  if (ENV.twilioAccountSid && ENV.twilioAuthToken) {
    return { username: ENV.twilioAccountSid, password: ENV.twilioAuthToken };
  }
  if (ENV.twilioApiKey && ENV.twilioApiSecret) {
    return { username: ENV.twilioApiKey, password: ENV.twilioApiSecret };
  }
  return null;
}

export function isTwilioVerifyConfigured(): boolean {
  return Boolean(twilioCredentials() && ENV.twilioVerifyServiceSid);
}

function twilioAuthorizationHeader(): string {
  const credentials = twilioCredentials();
  if (!credentials) throw new Error("Twilio credentials are not configured.");
  return `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString("base64")}`;
}

async function twilioVerifyRequest(path: "Verifications" | "VerificationCheck", body: Record<string, string>): Promise<TwilioVerificationResponse> {
  if (!isTwilioVerifyConfigured()) {
    throw new Error("Phone verification is not configured yet. Please contact Old Guys Cabinetry for assistance.");
  }

  const response = await fetch(
    `https://verify.twilio.com/v2/Services/${encodeURIComponent(ENV.twilioVerifyServiceSid)}/${path}`,
    {
      method: "POST",
      headers: {
        authorization: twilioAuthorizationHeader(),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(body).toString(),
    },
  );

  if (!response.ok) {
    // Twilio's error body is JSON carrying a numeric code: 20003 is a bad
    // credential, 60200 a bad parameter, 60203 too many attempts. Log it so a
    // misconfigured key is diagnosable from the server log, while the caller
    // still gets one plain sentence.
    const detail = await response.text().catch(() => "");
    console.error(`[Twilio Verify] ${path} failed with HTTP ${response.status}: ${detail.slice(0, 300)}`);
    throw new Error(path === "Verifications"
      ? "We could not send a verification code. Check the mobile number and try again."
      : "We could not verify that code. Check the code and try again.");
  }

  return response.json() as Promise<TwilioVerificationResponse>;
}

export async function sendTwilioVerification(phoneE164: string): Promise<{ sid: string; status: string }> {
  const response = await twilioVerifyRequest("Verifications", { To: phoneE164, Channel: "sms" });
  if (!response.sid || !response.status) {
    throw new Error("The phone verification service returned an incomplete response. Please try again.");
  }
  return { sid: response.sid, status: response.status };
}

export async function checkTwilioVerification(phoneE164: string, code: string): Promise<boolean> {
  const response = await twilioVerifyRequest("VerificationCheck", { To: phoneE164, Code: code });
  return response.status === "approved";
}
