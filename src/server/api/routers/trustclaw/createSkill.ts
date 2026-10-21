import { TRPCError } from "@trpc/server";
import { Prisma } from "~/generated/prisma/client";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { requiredInputsSchema } from "./skills";
import { createSkillInput } from "./createSkill.schema";
import { indexSkillInHydra } from "./skill-retrieval";

export const createSkill = protectedProcedure
  .input(createSkillInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }

    const existing = await db.skill.findUnique({
      where: { instanceId_name: { instanceId: instance.id, name: input.name } },
      select: { id: true },
    });
    if (existing) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `You already have a skill named "${input.name}".`,
      });
    }

    let created;
    try {
      created = await db.skill.create({
        data: {
          instanceId: instance.id,
          name: input.name,
          whenToUse: input.whenToUse,
          instructions: input.instructions,
          requiredInputs: input.requiredInputs,
          isPreset: false,
        },
        select: {
          id: true,
          name: true,
          whenToUse: true,
          instructions: true,
          requiredInputs: true,
          enabled: true,
          isPreset: true,
        },
      });
    } catch (err) {
      // Check-then-create race: a concurrent create with the same name lands
      // here as a unique violation - surface it as the same friendly CONFLICT.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `You already have a skill named "${input.name}".`,
        });
      }
      throw err;
    }
    // Mirror the trigger text into the skill collection so semantic
    // selection can find it. Never throws.
    await indexSkillInHydra(instance.id, {
      name: created.name,
      whenToUse: created.whenToUse,
    });
    recordActivity(instance.id, {
      kind: "skill",
      key: `skill_${created.id}`,
      title: `Created skill "${created.name}"`,
      text: `When to use: ${created.whenToUse}`,
    });

    return {
      ...created,
      requiredInputs: requiredInputsSchema
        .catch([])
        .parse(created.requiredInputs),
    };
  });
