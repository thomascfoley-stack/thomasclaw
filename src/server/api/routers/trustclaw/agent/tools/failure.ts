import { TRPCError } from "@trpc/server";
import { HydraError } from "~/server/clients/hydradb";
import { MemoryLimitError, MemoryOwnerGoneError } from "~/server/memory";

// What a tool that failed tells the model, which may tell the person, and
// which is saved in the reply: the reason when it was written for people,
// otherwise the sentence given. The details belong in the log.
export function failureReason(error: unknown, otherwise: string): string {
  const forPeople =
    error instanceof MemoryLimitError ||
    error instanceof MemoryOwnerGoneError ||
    error instanceof HydraError ||
    (error instanceof TRPCError && error.code !== "INTERNAL_SERVER_ERROR");
  return forPeople && error.message ? error.message : otherwise;
}

// Of the database or of reading what it answered: a page of code.
export function isDatabaseError(error: unknown): error is Error {
  return (
    error instanceof Error && /^(?:Prisma|DriverAdapter|Zod)/.test(error.name)
  );
}

export const MEMORY_UNREACHABLE = "Memory couldn't be reached just now.";
