import { z } from "zod";

// Sign-in is the OAuth 2.0 device authorization grant (RFC 8628) served by
// Better Auth's device-authorization plugin: the app asks for a code, the
// user approves it on the web (where any sign-in method works, Google
// included), and the app polls for the session token.

export const MOBILE_CLIENT_ID = "trustclaw-mobile";
export const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";

// RFC 8628 section 3.5: slow_down adds 5 seconds to the interval.
const SLOW_DOWN_STEP_MS = 5_000;

export const deviceCodeResponse = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1),
  verification_uri: z.string(),
  verification_uri_complete: z.string(),
  expires_in: z.number(),
  interval: z.number(),
});
export type DeviceCodeResponse = z.infer<typeof deviceCodeResponse>;

const tokenSuccess = z.object({ access_token: z.string().min(1) });
const tokenError = z.object({ error: z.string() });

export type PollDecision =
  | { kind: "signed-in"; token: string }
  | { kind: "wait"; intervalMs: number }
  | { kind: "stop"; message: string };

// What one poll of /device/token means for the sign-in screen.
export function decidePoll(
  status: number,
  body: unknown,
  intervalMs: number,
): PollDecision {
  if (status === 200) {
    const ok = tokenSuccess.safeParse(body);
    return ok.success
      ? { kind: "signed-in", token: ok.data.access_token }
      : { kind: "stop", message: "The server answered without a token." };
  }
  const failure = tokenError.safeParse(body);
  switch (failure.success ? failure.data.error : null) {
    case "authorization_pending":
      return { kind: "wait", intervalMs };
    case "slow_down":
      return { kind: "wait", intervalMs: intervalMs + SLOW_DOWN_STEP_MS };
    case "expired_token":
      return {
        kind: "stop",
        message: "That code expired. Start sign-in again.",
      };
    case "access_denied":
      return { kind: "stop", message: "Sign-in was denied on the web." };
    case "invalid_grant":
      return {
        kind: "stop",
        message: "That code is no longer valid. Start sign-in again.",
      };
    default:
      return {
        kind: "stop",
        message: `Sign-in failed (HTTP ${status}). Try again.`,
      };
  }
}

// Shown grouped for reading aloud or typing: ABCD-EFGH.
export function formatUserCode(code: string): string {
  const clean = code.replace(/-/g, "").toUpperCase();
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

// The approval page on the server the app talks to, never a URL the server
// returned: verification_uri is built from the server's own base URL setting,
// which can name another host.
export function verificationUrl(apiUrl: string, userCode: string): string {
  return `${apiUrl}/device?user_code=${encodeURIComponent(userCode)}`;
}
