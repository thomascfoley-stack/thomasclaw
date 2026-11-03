import "server-only";

import { timingSafeEqual } from "node:crypto";
import { env } from "~/env";
import { verifyQstashSignature } from "~/server/clients/qstash";
import { sdrRouteUrl } from "./schedule";

// Machine authentication for /api/sdr/*: the cron bearer (Vercel cron, the
// backstop, Run now, the worker) or a QStash signature over the exact route
// URL QStash was given. Development is open, like the other cron routes.
// Nothing here logs a secret, a signature or a body.

export type SdrMachineAuth =
  | { ok: true; via: "bearer" | "qstash" | "dev" }
  | { ok: false; response: Response };

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function authorizeSdrBearer(req: Request): SdrMachineAuth {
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
    return { ok: false, response: new Response("Unauthorized", { status: 401 }) };
  }
  return { ok: true, via: "bearer" };
}

export async function authorizeSdrPost(
  req: Request,
  rawBody: string,
  route: "run" | "sweep",
): Promise<SdrMachineAuth> {
  const bearer = authorizeSdrBearer(req);
  if (bearer.ok) return bearer;
  const signature = req.headers.get("upstash-signature");
  if (!signature) return bearer;
  let expected: string;
  try {
    expected = sdrRouteUrl(route);
  } catch {
    return { ok: false, response: new Response("Unauthorized", { status: 401 }) };
  }
  if (await verifyQstashSignature(signature, rawBody, expected)) {
    return { ok: true, via: "qstash" };
  }
  return { ok: false, response: new Response("Unauthorized", { status: 401 }) };
}
