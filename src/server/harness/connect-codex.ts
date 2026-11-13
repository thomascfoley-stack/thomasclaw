import { db } from "~/server/clients/db";
import { encryptSecret } from "~/server/clients/crypto";
import { recordActivity } from "~/server/api/routers/trustclaw/activity-memory";
import { parseCodexAuth } from "./codex-auth";
import { hashPairingCode } from "./pairing";

export type ConnectCodexResult =
  | { ok: true; account: string | null }
  | { ok: false; status: 400 | 401; error: string };

// Stores a Codex sign-in for the instance that minted the pairing code. The
// code is spent in the same conditional write, so a second use changes
// nothing; a bad file leaves the code usable for another try.
export async function connectCodexWithPairingCode(input: {
  code: string | null;
  body: string;
  now: Date;
}): Promise<ConnectCodexResult> {
  const denied = {
    ok: false as const,
    status: 401 as const,
    error: "Pairing code is missing, used or expired. Start again in Settings.",
  };
  if (!input.code) return denied;
  const hash = hashPairingCode(input.code);
  const instance = await db.composioClawInstance.findFirst({
    where: { codexPairHash: hash, codexPairExpiresAt: { gt: input.now } },
    select: { id: true },
  });
  if (!instance) return denied;

  const auth = parseCodexAuth(input.body);
  if (!auth.ok) return { ok: false, status: 400, error: auth.reason };

  const claimed = await db.composioClawInstance.updateMany({
    where: {
      id: instance.id,
      codexPairHash: hash,
      codexPairExpiresAt: { gt: input.now },
    },
    data: {
      codexAuth: encryptSecret(auth.json),
      codexAccount: auth.account,
      codexConnectedAt: input.now,
      codexPairHash: null,
      codexPairExpiresAt: null,
    },
  });
  if (claimed.count === 0) return denied;

  recordActivity(instance.id, {
    kind: "integration",
    title: "Connected a Codex subscription for Ultra Agent",
    key: "harness:codex",
  });
  return { ok: true, account: auth.account };
}
