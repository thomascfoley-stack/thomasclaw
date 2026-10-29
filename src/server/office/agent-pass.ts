import "server-only";
import { db } from "~/server/clients/db";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { hashOfficeToken, newOfficeToken } from "./feed-token";

// The agent pass (docs/bot-office.md, Spaces): the one credential an outside
// agent gets. Created from "Bring an agent", shown once, stored as a hash,
// scoped (report today, read later), expiring 90 days after its last use,
// rate-limited, revocable in one click. Every call checks it is still live.

export const PASS_IDLE_DAYS = 90;
export const PASS_MIN_INTERVAL_MS = 5_000;
export const PASS_SCOPES = ["report", "read"] as const;
export type PassScope = (typeof PASS_SCOPES)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

export type AgentPassAuth =
  | { ok: true; pass: { id: string; userId: string; name: string; scopes: string[] } }
  | { ok: false; status: 401 | 403 | 429; error: string };

export async function createAgentPass(params: {
  userId: string;
  name: string;
  scopes?: PassScope[];
  now?: Date;
}): Promise<{ id: string; token: string; tokenHint: string }> {
  const now = params.now ?? new Date();
  const { token, tokenHash, tokenHint } = newOfficeToken();
  const scopes = [...new Set(["report", ...(params.scopes ?? [])])];
  const row = await db.officeAgentPass.create({
    data: {
      userId: params.userId,
      name: params.name,
      tokenHash,
      tokenHint,
      scopes,
      expiresAt: new Date(now.getTime() + PASS_IDLE_DAYS * DAY_MS),
    },
    select: { id: true },
  });
  recordActivityForUser(params.userId, {
    kind: "integration",
    title: `Created an agent pass for ${params.name}`,
    text: "The agent can report its status to the Bot Office with it.",
    key: `agent_pass_${row.id}`,
  });
  return { id: row.id, token, tokenHint };
}

export async function authenticateAgentPass(
  token: string | null,
  scope: PassScope,
  now = new Date(),
  // The memory endpoint takes bursts (an agent catching up), so it opts out
  // of the status push's minimum interval.
  options: { minIntervalMs?: number } = {},
): Promise<AgentPassAuth> {
  const minIntervalMs = options.minIntervalMs ?? PASS_MIN_INTERVAL_MS;
  if (!token) {
    return { ok: false, status: 401, error: "Missing office_ bearer token" };
  }
  const pass = await db.officeAgentPass.findUnique({
    where: { tokenHash: hashOfficeToken(token) },
    select: {
      id: true,
      userId: true,
      name: true,
      scopes: true,
      revokedAt: true,
      expiresAt: true,
      lastUsedAt: true,
    },
  });
  if (!pass) {
    return { ok: false, status: 401, error: "Unknown or revoked pass" };
  }
  if (pass.revokedAt) {
    return { ok: false, status: 401, error: "This pass was revoked" };
  }
  if (pass.expiresAt.getTime() < now.getTime()) {
    return {
      ok: false,
      status: 401,
      error: `This pass expired after ${PASS_IDLE_DAYS} days without use. Create a new one.`,
    };
  }
  if (!pass.scopes.includes(scope)) {
    return { ok: false, status: 403, error: `This pass can't ${scope}` };
  }
  if (
    minIntervalMs > 0 &&
    pass.lastUsedAt &&
    now.getTime() - pass.lastUsedAt.getTime() < minIntervalMs
  ) {
    return {
      ok: false,
      status: 429,
      error: `Too many calls: wait ${Math.ceil(minIntervalMs / 1000)}s between pushes`,
    };
  }
  return {
    ok: true,
    pass: { id: pass.id, userId: pass.userId, name: pass.name, scopes: pass.scopes },
  };
}

// Each use pushes the expiry out another 90 days. A memory push renews the
// pass without stamping lastUsedAt, which the status push's interval reads,
// so a memory push never makes the status push right behind it wait.
export async function touchAgentPass(
  id: string,
  now = new Date(),
  options: { stamp?: boolean } = {},
): Promise<void> {
  await db.officeAgentPass.update({
    where: { id },
    data: {
      ...(options.stamp === false ? {} : { lastUsedAt: now }),
      expiresAt: new Date(now.getTime() + PASS_IDLE_DAYS * DAY_MS),
      useCount: { increment: 1 },
    },
  });
}

export async function revokeAgentPass(params: {
  userId: string;
  passId: string;
}): Promise<boolean> {
  const result = await db.officeAgentPass.updateMany({
    where: { id: params.passId, userId: params.userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (result.count > 0) {
    recordActivityForUser(params.userId, {
      kind: "integration",
      title: "Revoked an agent pass",
      key: `agent_pass_${params.passId}`,
    });
  }
  return result.count > 0;
}

export async function listAgentPasses(userId: string) {
  const rows = await db.officeAgentPass.findMany({
    where: { userId, revokedAt: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      tokenHint: true,
      scopes: true,
      useCount: true,
      lastUsedAt: true,
      expiresAt: true,
      createdAt: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    tokenHint: r.tokenHint,
    scopes: r.scopes,
    useCount: r.useCount,
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
    expiresAt: r.expiresAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }));
}
