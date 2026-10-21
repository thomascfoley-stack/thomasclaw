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
import { TRIAGE_BAND_LABELS } from "~/server/radar/config";
import { radarDashboardUrl } from "~/server/radar/runtime";
import { getRadarSettings } from "~/server/radar/settings";
import {
  buildAccountShareMessage,
  slackPreviewLines,
  type DigestSignal,
} from "~/server/radar/slack-format";
import { loadAccount } from "./account-loader";
import { leadStatusLine } from "./lead-summary";
import { formatPtLabel, getAsOf } from "./query-helpers";
import { shareAccountToSlackInput } from "./shareAccountToSlack.schema";
import type { SignalLine } from "./signal-line";

export function toDigestSignal(s: SignalLine): DigestSignal {
  return {
    id: s.id,
    actionLabel: s.actionLabel,
    actionUrl: s.actionUrl,
    repName: s.rep.name,
    repRoleLabel: s.rep.roleLabel ?? "rep",
    competitorName: s.rep.competitorName,
    personName: s.person.name,
    personTitle: s.person.title,
    personIsIcpBuyer: s.person.isIcpBuyer,
    authorIsCompany: s.person.isCompanyPage,
    text: s.text,
    quality:
      s.quality.strength && s.quality.reason
        ? { strength: s.quality.strength, reason: s.quality.reason }
        : null,
  };
}

// "Send to Slack" (docs/radar-redesign-plan.md 6.2): builds the account
// message, stores it as a draft action and returns the preview the user
// approves. Posts from the user's own Slack when connected, else as the
// Radar sender.
export const shareAccountToSlack = radarProcedure
  .input(shareAccountToSlackInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    const now = new Date();
    const asOf = await getAsOf();
    if (asOf.asOf === null) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No completed scan yet",
      });
    }
    const [account, settings, mine] = await Promise.all([
      loadAccount({ asOf, window: "30d", companyId: input.companyId, now }),
      getRadarSettings(),
      checkSlackConnection(me.id),
    ]);
    if (!account) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Not an account Radar tracks",
      });
    }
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

    const lead = account.leads[0] ?? null;
    const message = buildAccountShareMessage({
      name: account.company.name,
      tier: account.tier.tier,
      bandLabel: TRIAGE_BAND_LABELS[account.band],
      dashboardUrl: radarDashboardUrl({ company: account.company.id }),
      asOfLabel: formatPtLabel(asOf.asOf),
      sharedBy: me.email,
      reasons: account.reasons.map((r) => r.text),
      tierReason: account.tier.tierReason,
      people: account.people.map((p) => ({
        name: p.name,
        title: p.title,
        linkedinUrl: p.linkedinUrl,
        isIcpBuyer: p.isIcpBuyer,
      })),
      lead: lead
        ? {
            competitorName: lead.competitorName,
            ceoName: lead.ceo.name,
            ceoActionLabel: lead.ceoAction?.label ?? "engaged with",
            ceoActionUrl:
              lead.ceoAction?.url ?? lead.ceoAction?.postUrl ?? null,
            authorName: lead.author?.name ?? null,
            statusLine: leadStatusLine(lead, settings.corroborationWindowDays),
          }
        : null,
      signals: account.days.flatMap((d) => d.signals).map(toDigestSignal),
    });
    const invalid = validateSlackMessage(message);
    if (invalid) {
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
      kind: "slack_share",
      riskClass: "r3",
      status: "draft",
      companyId: account.company.id,
      payload,
      summary: `Post ${account.company.name} to ${settings.slackChannelLabel}`,
      actor: { userId: me.id, email: me.email },
      previewHash,
    });
    const action = toActionView(row);
    if (!action) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    }
    return {
      action,
      previewHash,
      previewLines: slackPreviewLines(message),
      channelLabel: settings.slackChannelLabel,
      asEmail: as === "me" ? me.email : settings.slackSenderEmail,
    };
  });
