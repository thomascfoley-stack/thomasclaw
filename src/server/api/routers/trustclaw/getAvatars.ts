import { TRPCError } from "@trpc/server";
import { avatarRigSchema, DEFAULT_RIG, fitRig } from "~/lib/live-avatar/rig";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";

// The avatars the user has uploaded, newest first: each one's name and rig.
// Its picture is served by /api/avatar/[id].
export const getAvatars = protectedProcedure.query(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { id: true },
  });
  if (!instance) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
  }
  const avatars = await db.customAvatar.findMany({
    where: { instanceId: instance.id },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, rig: true },
  });
  return avatars.map((avatar) => {
    const rig = avatarRigSchema.safeParse(avatar.rig);
    return {
      id: avatar.id,
      name: avatar.name,
      rig: rig.success ? fitRig(rig.data) : DEFAULT_RIG,
    };
  });
});
