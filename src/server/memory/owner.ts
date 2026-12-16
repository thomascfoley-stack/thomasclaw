import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";

// Whose memory it is: a person's agent (its instance) or a shared space. Every
// function here needs one, and every query filters on it.
export type MemoryOwner =
  | { instanceId: string; spaceId?: undefined }
  | { spaceId: string; instanceId?: undefined };

// The database, or the transaction a caller is in.
export type MemoryClient = Prisma.TransactionClient;

export function instanceOwner(instanceId: string): MemoryOwner {
  const owner = { instanceId };
  ownerColumns(owner);
  return owner;
}

// Not a permission check: the caller has already shown that the person is in
// the space (requireSpaceMember).
export function spaceOwner(spaceId: string): MemoryOwner {
  const owner = { spaceId };
  ownerColumns(owner);
  return owner;
}

export type OwnerColumns = {
  ownerId: string;
  instanceId: string | null;
  spaceId: string | null;
};

// Throws rather than let a missing id through: Prisma reads an undefined
// filter as "everybody's".
export function ownerColumns(owner: MemoryOwner): OwnerColumns {
  const instanceId = owner.instanceId ?? null;
  const spaceId = owner.spaceId ?? null;
  const ownerId = instanceId ?? spaceId;
  if (!ownerId || (instanceId !== null && spaceId !== null)) {
    throw new Error("Memory needs exactly one owner.");
  }
  return { ownerId, instanceId, spaceId };
}

// The account or space was deleted. Work that was still running can ignore
// this: there is nobody left to save for.
export class MemoryOwnerGoneError extends Error {
  override readonly name = "MemoryOwnerGoneError";
  constructor() {
    super("This account or space no longer exists.");
  }
}

// A long text is many rows, and another save may have to finish first.
const WRITE_WAIT = { maxWait: 15_000, timeout: 45_000 };

// The last write each owner has waiting in this process.
const lastWrite = new Map<string, Promise<void>>();

// Waiting for the lock holds a database connection, and there are few: an
// owner's writes wait here for each other first, so that they never take all
// of them away from the chats.
function inTurn<T>(ownerId: string, write: () => Promise<T>): Promise<T> {
  const result = (lastWrite.get(ownerId) ?? Promise.resolve()).then(write);
  const done: Promise<void> = result
    .then(
      () => undefined,
      () => undefined,
    )
    .then(() => {
      if (lastWrite.get(ownerId) === done) lastWrite.delete(ownerId);
    });
  lastWrite.set(ownerId, done);
  return result;
}

// A transaction that writes to an owner's memory and, with it, something else.
// Touch the memory first, so that the owner is locked before the rest, and give
// `tx` to every call in it: one without would wait for this one to end.
export function withOwnerTransaction<T>(
  owner: MemoryOwner,
  write: (tx: MemoryClient) => Promise<T>,
): Promise<T> {
  return inTurn(ownerColumns(owner).ownerId, () =>
    db.$transaction(write, WRITE_WAIT),
  );
}

// Runs a write with the owner locked, in the caller's transaction or a new
// one: writes for one owner happen one after the other, so a limit checked is a
// limit kept, and the owner can't be deleted halfway through.
export async function withOwnerLocked<T>(
  owner: MemoryOwner,
  tx: MemoryClient | undefined,
  write: (tx: MemoryClient, columns: OwnerColumns) => Promise<T>,
): Promise<T> {
  const columns = ownerColumns(owner);
  const run = async (client: MemoryClient) => {
    await client.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`memory:${columns.ownerId}`}, 0))
    `;
    const found =
      columns.instanceId !== null
        ? await client.$executeRaw`
            SELECT 1 FROM composio_claw_instance
            WHERE id = ${columns.instanceId} FOR KEY SHARE
          `
        : await client.$executeRaw`
            SELECT 1 FROM office_space
            WHERE id = ${columns.spaceId} FOR KEY SHARE
          `;
    if (found === 0) throw new MemoryOwnerGoneError();
    return write(client, columns);
  };
  return tx ? run(tx) : withOwnerTransaction(owner, run);
}
