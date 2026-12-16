import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { claudeKeySourceFor } from "./agent/resolve-model";
import { DEFAULT_MODEL } from "./createInstance.schema";
import { modelAfterDelete } from "./deleteCustomModel.fallback";

export const deleteCustomModel = protectedProcedure
  .input(z.object({ id: z.string() }))
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: {
        id: true,
        anthropicModel: true,
        agentAModel: true,
        anthropicApiKey: true,
      },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    const models = await db.customModel.findMany({
      where: { instanceId: instance.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, modelId: true, providerApiKey: true },
    });
    const model = models.find((m) => m.id === input.id);
    if (!model) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Model not found" });
    }

    // If the agent was pointed at this model - as the main (B) model or the
    // voice-front (A) model - fall back so the next run doesn't resolve a
    // now-missing id and fail with a misleading "add your API key" error.
    const next = modelAfterDelete(
      models
        .filter((m) => m !== model)
        .map((m) => ({ modelId: m.modelId, hasKey: !!m.providerApiKey })),
      !!claudeKeySourceFor(ctx.session.user, !!instance.anthropicApiKey),
    );
    const instanceData = {
      ...(instance.anthropicModel === model.modelId
        ? { anthropicModel: next?.modelId ?? DEFAULT_MODEL }
        : {}),
      ...(instance.agentAModel === model.modelId ? { agentAModel: null } : {}),
    };
    await db.$transaction([
      ...(Object.keys(instanceData).length > 0
        ? [
            db.composioClawInstance.update({
              where: { id: instance.id },
              data: instanceData,
            }),
          ]
        : []),
      db.customModel.delete({ where: { id: model.id } }),
    ]);
    recordActivity(instance.id, {
      kind: "model",
      title: `Removed custom model ${model.modelId}`,
    });

    return { ok: true as const };
  });
