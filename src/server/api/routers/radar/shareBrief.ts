import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import {
  checkSlackConnection,
  validateSlackMessage,
} from "~/server/clients/radar-slack";
import {
  createAction,
  previewHashOf,
  toActionView,
} from "~/server/radar/actions";
import type { SlackSharePayload } from "~/server/radar/action-payloads";
import { buildBriefMarkdown } from "~/server/radar/brief-markdown";
import { RADAR_WINDOW_LABELS, TRIAGE_BAND_LABELS } from "~/server/radar/config";
import { radarDashboardUrl } from "~/server/radar/runtime";
import { getRadarSettings } from "~/server/radar/settings";
import {
  buildBriefMessages,
  slackPreviewLines,
  type BriefShareItem,
} from "~/server/radar/slack-format";
import { formatPtLabel, getAsOf } from "./query-helpers";
import { loadQueue, type QueueRow } from "./queue-loader";
import { shareBriefInput } from "./shareBrief.schema";

const MAX_ITEMS_PER_BAND = 15;

function toItem(r: QueueRow): BriefShareItem {
  return {
    companyId: r.company.id,
    name: r.company.name,
    tier: r.company.tier,
    bandLabel: TRIAGE_BAND_LABELS[r.band],
    reasons: r.reasons.map((c) => c.text),
    dashboardUrl: radarDashboardUrl({ company: r.company.id }),
  };
}

// The shareable brief (docs/radar-redesign-plan.md 6.2): Markdown to copy,
// or a Slack draft to approve. Never a public link.
export const shareBrief = radarProcedure
  .input(shareBriefInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    const asOf = await getAsOf();
    if (asOf.asOf === null) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No completed scan yet",
      });
    }
    const { rows, counts, brief } = await loadQueue({
      asOf,
      window: input.window,
      icpOnly: input.icpOnly,
      now: new Date(),
    });
    const windowLabel = RADAR_WINDOW_LABELS[input.window].label;
    const asOfLabel = formatPtLabel(asOf.asOf);
    const dashboardUrl = radarDashboardUrl({ window: input.window });
    const act = rows
      .filter((r) => r.band === "act")
      .slice(0, MAX_ITEMS_PER_BAND);
    const look = rows
      .filter((r) => r.band === "look")
      .slice(0, MAX_ITEMS_PER_BAND);

    if (input.destination === "markdown") {
      return {
        destination: "markdown" as const,
        markdown: buildBriefMarkdown({
          windowLabel,
          asOfLabel,
          sentence: brief,
          counts,
          rows: [...act, ...look].map((r) => ({
            companyId: r.company.id,
            name: r.company.name,
            tier: r.company.tier,
            band: r.band,
            reasons: r.reasons.map((c) => c.text),
            dashboardUrl: radarDashboardUrl({ company: r.company.id }),
          })),
          dashboardUrl,
          sharedBy: me.email,
        }),
      };
    }

    const [settings, mine] = await Promise.all([
      getRadarSettings(),
      checkSlackConnection(me.id),
    ]);
    const as: SlackSharePayload["as"] | null = mine.connected
      ? "me"
      : settings.slackSenderUserId
        ? "sender"
        : null;
    if (!as) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "Connect Slack in Toolkits, or set a Radar Slack sender in Settings",
      });
    }
    const [message] = buildBriefMessages(act.map(toItem), look.map(toItem), {
      windowLabel,
      asOfLabel,
      sentence: brief,
      counts,
      dashboardUrl,
      sharedBy: me.email,
    });
    const invalid = message ? validateSlackMessage(message) : "empty";
    if (!message || invalid) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: `Could not build the Slack message (${invalid})`,
      });
    }
    const payload: SlackSharePayload = {
      channelId: settings.slackChannelId,
      channelLabel: settings.slackChannelLabel,
      as,
      message,
    };
    const previewHash = previewHashOf(JSON.stringify(message));
    const row = await createAction({
      kind: "brief_share",
      riskClass: "r3",
      status: "draft",
      companyId: null,
      payload,
      summary: `Post the ${windowLabel} brief to ${settings.slackChannelLabel}`,
      actor: { userId: me.id, email: me.email },
      previewHash,
    });
    const action = toActionView(row);
    if (!action) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    return {
      destination: "slack" as const,
      action,
      previewHash,
      previewLines: slackPreviewLines(message),
      channelLabel: settings.slackChannelLabel,
      asEmail: as === "me" ? me.email : settings.slackSenderEmail,
    };
  });
