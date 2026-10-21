import { z } from "zod";
import {
  DEVICE_GRANT_TYPE,
  MOBILE_CLIENT_ID,
  deviceCodeResponse,
  type DeviceCodeResponse,
} from "./device-flow";

// Better Auth endpoints, called with plain fetch: the app holds a bearer
// session token (Better Auth's bearer plugin), not cookies.

const REQUEST_TIMEOUT_MS = 15_000;

const sessionResponse = z
  .object({
    user: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
    }),
  })
  .nullable();
export type SessionUser = NonNullable<z.infer<typeof sessionResponse>>["user"];

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function requestDeviceCode(
  apiUrl: string,
): Promise<DeviceCodeResponse> {
  const res = await fetch(`${apiUrl}/api/auth/device/code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: MOBILE_CLIENT_ID }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const parsed = deviceCodeResponse.safeParse(await readJson(res));
  if (!res.ok || !parsed.success) {
    throw new Error(
      res.status === 404
        ? "This server doesn't support app sign-in yet."
        : `Couldn't start sign-in (HTTP ${res.status}).`,
    );
  }
  return parsed.data;
}

export async function pollDeviceToken(
  apiUrl: string,
  deviceCode: string,
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${apiUrl}/api/auth/device/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: DEVICE_GRANT_TYPE,
      device_code: deviceCode,
      client_id: MOBILE_CLIENT_ID,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: res.status, body: await readJson(res) };
}

// null: the token is no longer a live session (signed out, expired, revoked).
// Throws on network or server failure, so a flaky connection doesn't sign
// the user out.
export async function fetchSessionUser(
  apiUrl: string,
  token: string,
): Promise<SessionUser | null> {
  const res = await fetch(`${apiUrl}/api/auth/get-session`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Session check failed (HTTP ${res.status}).`);
  const parsed = sessionResponse.safeParse(await readJson(res));
  if (!parsed.success) throw new Error("Unexpected session response.");
  return parsed.data?.user ?? null;
}

// Best effort: the local token is cleared whatever the server says.
export async function revokeSession(
  apiUrl: string,
  token: string,
): Promise<void> {
  await fetch(`${apiUrl}/api/auth/sign-out`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: "{}",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch(() => undefined);
}
