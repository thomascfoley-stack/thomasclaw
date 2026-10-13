import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import type { SlackDelivery } from "~/server/clients/radar-slack";
import { sendSlackTestMessage } from "~/server/radar/publish";
import { getRadarSettings } from "~/server/radar/settings";
import { sendSlackTestInput } from "./sendSlackTest.schema";

function slackErrorMessage(
  code: string,
  delivery: SlackDelivery,
  channelLabel: string,
): string {
  if (delivery === "unknown") {
    return `Slack didn't confirm the test message (${code}). Check ${channelLabel} before trying again.`;
  }
  switch (code) {
    case "not_in_channel":
      return `The sender isn't in ${channelLabel}. Invite them to the channel.`;
    case "channel_not_found":
    case "is_archived":
      return `Slack can't post to ${channelLabel} (${code}). Check the channel id in Settings.`;
    case "invalid_auth":
    case "not_authed":
    case "token_revoked":
    case "token_expired":
    case "account_inactive":
      return `The sender's Slack connection is no longer valid (${code}). Reconnect Slack in Toolkits.`;
    case "missing_scope":
    case "no_permission":
    case "restricted_action":
      return `The sender's Slack account isn't allowed to post there (${code}).`;
    case "ratelimited":
    case "rate_limited":
      return "Slack is rate limiting the sender. Try again in a minute.";
    case "sender_unavailable":
      return "The sender's Slack connection is unavailable. Reconnect Slack in Toolkits.";
    default:
      return `Slack test message failed (${code}).`;
  }
}

// Sends one test message as the configured sender. A deliberate user action:
// errors surface as a toast and nothing is retried automatically.
export const sendSlackTest = radarProcedure
  .input(sendSlackTestInput)
  .mutation(async ({ ctx }) => {
    const result = await sendSlackTestMessage({
      email: ctx.session.user.email,
    });
    if (result.ok) return { ok: true as const };
    if (result.code === "no_sender") {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "No Slack sender set",
      });
    }
    const settings = await getRadarSettings();
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: slackErrorMessage(
        result.code,
        result.delivery,
        settings.slackChannelLabel,
      ),
    });
  });
