import "server-only";

import { timingSafeEqual } from "node:crypto";
import { env } from "~/env";
import { verifyQstashSignature } from "~/server/clients/qstash";
import { RADAR_WEBHOOK_SECRET_TRANSPORT } from "./config";
import { radarRouteUrl, type RadarRoute } from "./runtime";
import { jsonValueSchema, type JsonValue } from "./types";

// Machine authentication for the /api/radar/* route handlers
// (docs/competitor-radar.md, WP3). Nothing here ever logs a secret, a
// signature or a request body.

export const RADAR_WEBHOOK_SECRET_HEADER = "x-radar-webhook-secret";

// Constant-time compare so a secret can't leak through response timing.
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export type MachineAuth =
  | { ok: true; via: "bearer" | "qstash" | "dev" }
  | { ok: false; response: Response };

// EXACTLY the /api/cron/trustclaw check: development is open (so the local
// trigger script works); otherwise CRON_SECRET must be set (fail closed, so a
// missing secret can't turn into "Bearer undefined") and the Authorization
// header must match it.
export function authorizeCronRequest(req: Request): MachineAuth {
  if (env.NODE_ENV === "development") return { ok: true, via: "dev" };
  if (typeof env.CRON_SECRET !== "string" || env.CRON_SECRET.length === 0) {
    return {
      ok: false,
      response: new Response("Server misconfigured: CRON_SECRET missing", {
        status: 503,
      }),
    };
  }
  const auth = req.headers.get("authorization") ?? "";
  if (!safeEqual(auth, `Bearer ${env.CRON_SECRET}`)) {
    return {
      ok: false,
      response: new Response("Unauthorized", { status: 401 }),
    };
  }
  return { ok: true, via: "bearer" };
}

function unauthorized(): { ok: false; response: Response } {
  return { ok: false, response: new Response("Unauthorized", { status: 401 }) };
}

// POST routes accept the cron bearer (self-dispatch, curl) or a QStash
// signature verified against the exact public route URL QStash was given.
export async function authorizeMachinePost(
  req: Request,
  rawBody: string,
  route: Exclude<RadarRoute, "apify-webhook">,
): Promise<MachineAuth> {
  const cron = authorizeCronRequest(req);
  if (cron.ok) return cron;

  const signature = req.headers.get("upstash-signature");
  if (!signature) return cron;

  let expected: string;
  try {
    expected = radarRouteUrl(route);
  } catch {
    console.warn(
      `[radar] qstash signature rejected route=${route} expected=<NEXT_PUBLIC_APP_URL unset>`,
    );
    return unauthorized();
  }

  if (await verifyQstashSignature(signature, rawBody, expected)) {
    return { ok: true, via: "qstash" };
  }
  console.warn(
    `[radar] qstash signature rejected route=${route} expected=${expected}`,
  );
  return unauthorized();
}

// Apify ad-hoc webhooks carry RADAR_APIFY_WEBHOOK_SECRET in a header set by
// headersTemplate, or in ?s= when the config fallback transport is "query".
export function authorizeApifyWebhook(
  req: Request,
  transport: "header" | "query" = RADAR_WEBHOOK_SECRET_TRANSPORT,
): { ok: true } | { ok: false; response: Response } {
  const secret = env.RADAR_APIFY_WEBHOOK_SECRET;
  if (!secret) {
    return {
      ok: false,
      response: new Response("Radar webhooks are not configured", {
        status: 503,
      }),
    };
  }

  let provided: string | null;
  if (transport === "query") {
    try {
      provided = new URL(req.url).searchParams.get("s");
    } catch {
      provided = null;
    }
  } else {
    provided = req.headers.get(RADAR_WEBHOOK_SECRET_HEADER);
  }

  if (!provided || !safeEqual(provided, secret)) return unauthorized();
  return { ok: true };
}

// Machine request bodies are untrusted: parse to JsonValue (null when the
// text is not JSON) and let the route's zod schema take it from there.
export function parseJsonBody(raw: string): JsonValue | null {
  try {
    const parsed = jsonValueSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
