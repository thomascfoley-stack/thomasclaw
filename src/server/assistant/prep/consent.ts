import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import type { PrepConsent } from "./prep.schema";

// Meeting prep sends source text to a model provider, so it runs only after
// the user has consented for the model they currently have selected. The
// consent is stored on the instance with that model id; a different selected
// model makes it inactive until the user consents again.

async function instanceFor(userId: string) {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: {
      id: true,
      anthropicModel: true,
      assistantPrepConsentAt: true,
      assistantPrepConsentModel: true,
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

export async function getPrepConsent(
  userId: string,
): Promise<PrepConsent & { instanceId: string }> {
  const instance = await instanceFor(userId);
  const granted =
    instance.assistantPrepConsentAt && instance.assistantPrepConsentModel
      ? {
          at: instance.assistantPrepConsentAt.toISOString(),
          model: instance.assistantPrepConsentModel,
        }
      : null;
  return {
    instanceId: instance.id,
    currentModel: instance.anthropicModel,
    granted,
    active: granted !== null && granted.model === instance.anthropicModel,
  };
}

export async function grantPrepConsent(
  userId: string,
  model: string,
): Promise<PrepConsent> {
  const instance = await instanceFor(userId);
  // The consent names the model the user saw; a Settings change in between
  // must not be consented to by accident.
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
    data: { assistantPrepConsentAt: at, assistantPrepConsentModel: model },
  });
  return {
    currentModel: model,
    granted: { at: at.toISOString(), model },
    active: true,
  };
}

export async function revokePrepConsent(userId: string): Promise<PrepConsent> {
  const instance = await instanceFor(userId);
  await db.composioClawInstance.update({
    where: { id: instance.id },
    data: { assistantPrepConsentAt: null, assistantPrepConsentModel: null },
  });
  return {
    currentModel: instance.anthropicModel,
    granted: null,
    active: false,
  };
}
