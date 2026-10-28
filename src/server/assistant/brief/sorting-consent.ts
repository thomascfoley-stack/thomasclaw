import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import type { SortingConsentView } from "./sorting-consent.schema";

// Inbox sorting sends each brief message's sender, recipients, subject and
// Gmail snippet to the selected model, so it runs only after the user has
// allowed that model. The consent is stored with the model id; a different
// selected model leaves the brief on rules only until the user allows it.

async function instanceFor(userId: string) {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: {
      id: true,
      anthropicModel: true,
      assistantSortingConsentAt: true,
      assistantSortingConsentModel: true,
      user: { select: { name: true } },
    },
  });
  if (!instance) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "No agent instance found for this user.",
    });
  }
  return instance;
}

export async function getSortingConsent(
  userId: string,
): Promise<SortingConsentView & { instanceId: string; userName: string }> {
  const instance = await instanceFor(userId);
  const granted =
    instance.assistantSortingConsentAt && instance.assistantSortingConsentModel
      ? {
          at: instance.assistantSortingConsentAt.toISOString(),
          model: instance.assistantSortingConsentModel,
        }
      : null;
  return {
    instanceId: instance.id,
    userName: instance.user.name,
    currentModel: instance.anthropicModel,
    granted,
    active: granted !== null && granted.model === instance.anthropicModel,
  };
}

export async function grantSortingConsent(
  userId: string,
  model: string,
): Promise<SortingConsentView> {
  const instance = await instanceFor(userId);
  if (instance.anthropicModel !== model) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Your selected model changed since this consent was shown. Review it again.",
    });
  }
  const at = new Date();
  await db.composioClawInstance.update({
    where: { id: instance.id },
    data: {
      assistantSortingConsentAt: at,
      assistantSortingConsentModel: model,
    },
  });
  return {
    currentModel: model,
    granted: { at: at.toISOString(), model },
    active: true,
  };
}

export async function revokeSortingConsent(
  userId: string,
): Promise<SortingConsentView> {
  const instance = await instanceFor(userId);
  await db.composioClawInstance.update({
    where: { id: instance.id },
    data: {
      assistantSortingConsentAt: null,
      assistantSortingConsentModel: null,
    },
  });
  return {
    currentModel: instance.anthropicModel,
    granted: null,
    active: false,
  };
}
