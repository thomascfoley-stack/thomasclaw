import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { checkSlackConnection } from "~/server/clients/radar-slack";
import { db } from "~/server/clients/db";
import { setSlackSenderInput } from "./setSlackSender.schema";
import { RADAR_SETTINGS_ID } from "./query-helpers";

// "Post to Slack from my connected Slack account". A user can only make
// THEMSELVES the sender (their Composio Slack connection must be active);
// any Radar user may clear the sender, which pauses publishing.
export const setSlackSender = radarProcedure
  .input(setSlackSenderInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;

    if (!input.enabled) {
      const data = {
        slackSenderUserId: null,
        slackSenderEmail: null,
        slackSenderSetAt: null,
        updatedByEmail: me.email,
      };
      await db.radarSettings.upsert({
        where: { id: RADAR_SETTINGS_ID },
        create: data,
        update: data,
      });
      return { senderEmail: null };
    }

    const connection = await checkSlackConnection(me.id);
    if (!connection.connected) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          connection.reason === "composio_error"
            ? "Couldn't check your Slack connection. Try again in a minute."
            : "Connect Slack in Toolkits first",
      });
    }

    const data = {
      slackSenderUserId: me.id,
      slackSenderEmail: me.email,
      slackSenderSetAt: new Date(),
      updatedByEmail: me.email,
    };
    await db.radarSettings.upsert({
      where: { id: RADAR_SETTINGS_ID },
      create: data,
      update: data,
    });
    return { senderEmail: me.email };
  });
