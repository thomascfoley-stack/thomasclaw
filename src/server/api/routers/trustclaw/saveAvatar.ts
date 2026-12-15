import { TRPCError } from "@trpc/server";
import { avatarRigSchema, fitRig } from "~/lib/live-avatar/rig";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { decodeAvatarImage, MAX_AVATARS } from "./avatar-image";
import { saveAvatarInput } from "./saveAvatar.schema";

// Adds an uploaded avatar, or changes the name and rig of one.
export const saveAvatar = protectedProcedure
  .input(saveAvatarInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const rig = fitRig(input.rig);

    if (input.id) {
      if (input.unlessFitted) {
        const saved = await db.customAvatar.findFirst({
          where: { id: input.id, instanceId: instance.id },
          select: { rig: true },
        });
        if (avatarRigSchema.safeParse(saved?.rig).data?.fitted) {
          return { id: input.id };
        }
      }
      const { count } = await db.customAvatar.updateMany({
        where: { id: input.id, instanceId: instance.id },
        data: { name: input.name, rig },
      });
      if (count === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Avatar not found" });
      }
      return { id: input.id };
    }

    const image = input.image ? decodeAvatarImage(input.image) : null;
    if (!image) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "That picture can't be used. Try a PNG, JPEG or WebP.",
      });
    }
    const kept = await db.customAvatar.count({
      where: { instanceId: instance.id },
    });
    if (kept >= MAX_AVATARS) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `You can keep ${MAX_AVATARS} avatars. Delete one to add another.`,
      });
    }
    const avatar = await db.customAvatar.create({
      data: {
        instanceId: instance.id,
        name: input.name,
        mimeType: image.mimeType,
        data: image.data,
        rig,
      },
      select: { id: true },
    });
    return { id: avatar.id };
  });
