import "server-only";

import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { SdrSettings } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { ptDateOf } from "./caps";
import { SDR_OPERATOR_MONACO_TOOLS } from "./config";
import {
  createMonacoClient,
  templateChannel,
  type CampaignStatusSettable,
  type MonacoCampaign,
  type MonacoClient,
} from "./monaco";
import { sdrText } from "./screening";
import { decryptSdrKeys, getSdrSettings } from "./settings";
import { ledgerKey } from "./store";
import { dbStore } from "./store-db";
import { openMonaco } from "./transport";
import type { SdrLaneId } from "./types";

// Campaigns from the command center (docs/sdr.md, Campaigns): list what
// Monaco has, launch a new one, pause or resume one, and point an outbound
// lane at one. Every write here happens on the owner's click, through an
// operator client whose tools no lane can name (config.ts), under the same
// key and identity check as a run, and leaves a ledger row. A lane run never
// touches a campaign: it enrols into the one its settings name, and that is
// all.

export type Channel = "email" | "linkedin";
export type OutboundLane = Extract<
  SdrLaneId,
  "email_outbound" | "linkedin_outbound"
>;

export const LANE_CHANNEL: Record<OutboundLane, Channel> = {
  email_outbound: "email",
  linkedin_outbound: "linkedin",
};

export type CampaignView = {
  id: string;
  name: string;
  status: string;
  templateId: string | null;
  templateName: string | null;
  createdAt: string | null;
  endDate: string | null;
  prioritized: boolean;
  usedBy: OutboundLane[];
};

export type TemplateView = {
  id: string;
  name: string;
  channel: Channel | null;
};

export type SenderView = {
  id: string;
  email: string | null;
  name: string | null;
};

export type CampaignsView = {
  campaigns: CampaignView[];
  templates: TemplateView[];
  senders: SenderView[];
  operatorSenderId: string;
  total: number | null;
};

const LIST_PAGE_SIZE = 100;
// Templates whose channel the list didn't show are read one by one, this
// many at most, so the picker can say email or LinkedIn.
const TEMPLATE_DETAILS_MAX = 25;

function monacoFailure(error: unknown): TRPCError {
  const message =
    error instanceof Error ? error.message : "Monaco did not answer.";
  return new TRPCError({ code: "BAD_GATEWAY", message: message.slice(0, 300) });
}

// One operator connection for one command-center action: the SDR's Monaco
// key, checked to act as the configured user before anything else.
async function withOperator<T>(
  fn: (monaco: MonacoClient, settings: SdrSettings) => Promise<T>,
): Promise<T> {
  const settings = await getSdrSettings();
  let keys: ReturnType<typeof decryptSdrKeys>;
  try {
    keys = decryptSdrKeys(settings);
  } catch {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "The stored keys could not be decrypted (ENCRYPTION_KEY changed?).",
    });
  }
  if (!keys.monaco) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Add the Monaco API key in Settings first.",
    });
  }
  let wire: Awaited<ReturnType<typeof openMonaco>>;
  try {
    wire = await openMonaco({
      url: settings.monacoMcpUrl,
      apiKey: keys.monaco,
    });
  } catch (error) {
    throw monacoFailure(error);
  }
  try {
    const monaco = createMonacoClient(wire.caller, {
      lane: "email_outbound",
      tools: ["get_me", ...SDR_OPERATOR_MONACO_TOOLS],
      campaignIds: [],
      sequenceActions: [],
      dryRun: false,
    });
    let me: Awaited<ReturnType<MonacoClient["getMe"]>>;
    try {
      me = await monaco.getMe();
    } catch (error) {
      throw monacoFailure(error);
    }
    if (me.userId !== settings.monacoUserId) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `The Monaco key acts as ${me.email ?? me.userId}, not the configured Monaco user.`,
      });
    }
    return await fn(monaco, settings);
  } finally {
    await wire.close();
  }
}

function usedBy(settings: SdrSettings, campaignId: string): OutboundLane[] {
  const out: OutboundLane[] = [];
  if (settings.emailCampaignId === campaignId) out.push("email_outbound");
  if (settings.linkedinCampaignId === campaignId) out.push("linkedin_outbound");
  return out;
}

function campaignView(
  c: MonacoCampaign,
  settings: SdrSettings,
  templateNames: ReadonlyMap<string, string>,
): CampaignView {
  return {
    id: c.id,
    name: sdrText(c.name ?? c.id, 120),
    status: (c.status ?? "unknown").toLowerCase(),
    templateId: c.template_id ?? null,
    templateName: c.template_id
      ? (templateNames.get(c.template_id) ?? null)
      : null,
    createdAt: c.created_at ?? null,
    endDate: c.end_date ?? null,
    prioritized: c.prioritized === true,
    usedBy: usedBy(settings, c.id),
  };
}

export async function listCampaignsView(): Promise<CampaignsView> {
  return withOperator(async (monaco, settings) => {
    try {
      const [campaigns, templates, users] = await Promise.all([
        monaco.listCampaigns({ pageSize: LIST_PAGE_SIZE, sort: "-created_at" }),
        monaco.listTemplates(),
        monaco.listUsers().catch(() => []),
      ]);
      const templateNames = new Map(
        templates.map((t) => [t.id, sdrText(t.name ?? t.id, 120)]),
      );
      const channels = new Map<string, Channel | null>(
        templates.map((t) => [t.id, templateChannel(t)]),
      );
      await Promise.all(
        templates
          .filter((t) => channels.get(t.id) === null)
          .slice(0, TEMPLATE_DETAILS_MAX)
          .map(async (t) => {
            try {
              channels.set(
                t.id,
                templateChannel(await monaco.getTemplate(t.id)),
              );
            } catch {
              channels.set(t.id, null);
            }
          }),
      );
      return {
        campaigns: campaigns.rows.map((c) =>
          campaignView(c, settings, templateNames),
        ),
        templates: templates.map((t) => ({
          id: t.id,
          name: sdrText(t.name ?? t.id, 120),
          channel: channels.get(t.id) ?? null,
        })),
        senders: users.map((u) => ({
          id: u.id,
          email: u.email ?? null,
          name:
            u.name ??
            ([u.first_name, u.last_name].filter(Boolean).join(" ") || null),
        })),
        operatorSenderId: settings.monacoUserId,
        total: campaigns.totalCount,
      };
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      throw monacoFailure(error);
    }
  });
}

async function channelOfTemplate(
  monaco: MonacoClient,
  templateId: string,
): Promise<Channel> {
  let template: Awaited<ReturnType<MonacoClient["getTemplate"]>>;
  try {
    template = await monaco.getTemplate(templateId);
  } catch (error) {
    throw monacoFailure(error);
  }
  const channel = templateChannel(template);
  if (!channel) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Monaco did not list this template's steps, so its channel is unknown.",
    });
  }
  return channel;
}

function assertChannel(lane: OutboundLane, channel: Channel): void {
  if (LANE_CHANNEL[lane] !== channel) {
    const laneLabel =
      lane === "email_outbound" ? "SDR 1 sends email" : "SDR 3 sends LinkedIn";
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `That campaign's template is ${channel === "email" ? "email" : "LinkedIn"}; ${laneLabel}.`,
    });
  }
}

async function pointLaneAt(
  lane: OutboundLane,
  campaign: { id: string; name: string | null; templateId: string | null },
  by: string,
): Promise<void> {
  const name = sdrText(campaign.name ?? campaign.id, 120);
  await db.sdrSettings.update({
    where: { id: "singleton" },
    data:
      lane === "email_outbound"
        ? {
            emailCampaignId: campaign.id,
            emailCampaignName: name,
            ...(campaign.templateId
              ? { emailTemplateId: campaign.templateId }
              : {}),
            updatedByEmail: by,
          }
        : {
            linkedinCampaignId: campaign.id,
            linkedinCampaignName: name,
            updatedByEmail: by,
          },
  });
}

export type LaunchCampaignInput = {
  name: string;
  templateId: string;
  dailyRate: number | null;
  startPaused: boolean;
  prioritized: boolean;
  endDate: string | null;
  assignTo: OutboundLane | null;
};

// Launch: an empty seed audience (Monaco needs one), the campaign with every
// send routed to the operator, then its status set to active (or paused when
// asked), and the lane pointed at it when asked. The ledger row is claimed
// first under the campaign's name, which Monaco keeps unique, so a second
// click cannot create it twice.
export async function launchCampaign(
  input: LaunchCampaignInput,
  by: string,
): Promise<CampaignView> {
  return withOperator(async (monaco, settings) => {
    const name = sdrText(input.name, 120);
    const channel = await channelOfTemplate(monaco, input.templateId);
    if (input.assignTo) assertChannel(input.assignTo, channel);
    const lane: SdrLaneId =
      input.assignTo ??
      (channel === "linkedin" ? "linkedin_outbound" : "email_outbound");
    const now = new Date();
    const runId = `operator:${randomUUID()}`;
    const key = ledgerKey.campaign("create", name);
    const claimed = await dbStore.claim({
      key,
      kind: "campaign",
      lane,
      runId,
      ptDate: ptDateOf(now),
      status: "pending",
    });
    if (!claimed) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "A campaign with this name was already launched from here.",
      });
    }

    let created: MonacoCampaign;
    try {
      const audience = await monaco.createAudience(
        sdrText(`${name} (SDR seed)`, 200),
      );
      created = await monaco.createCampaign({
        name,
        templateId: input.templateId,
        audienceIds: [audience.id],
        senderId: settings.monacoUserId,
        dailyRate: input.dailyRate,
        prioritized: input.prioritized,
        endDate: input.endDate,
      });
    } catch (error) {
      // Monaco refused or did not answer: nothing to point at, the name is
      // free again.
      await dbStore.update(key, { status: "failed" });
      throw monacoFailure(error);
    }

    const wanted: CampaignStatusSettable = input.startPaused
      ? "paused"
      : "active";
    let status = (created.status ?? "").toLowerCase();
    if (status !== wanted) {
      try {
        status =
          (
            await monaco.setCampaignStatus(created.id, wanted)
          ).status?.toLowerCase() ?? wanted;
      } catch (error) {
        // The campaign exists; say so rather than leave the row open.
        await dbStore.update(key, {
          status: "unknown",
          reasonCode: "status_not_set",
        });
        throw new TRPCError({
          code: "BAD_GATEWAY",
          message: `Monaco created the campaign but did not set it ${wanted}: ${error instanceof Error ? error.message.slice(0, 200) : "no answer"}. Set its status from the list.`,
        });
      }
    }
    await db.sdrLedger.updateMany({
      where: { key },
      data: { status: "done", campaignId: created.id, reasonCode: wanted },
    });
    if (input.assignTo) {
      await pointLaneAt(
        input.assignTo,
        {
          id: created.id,
          name: created.name ?? name,
          templateId: created.template_id ?? input.templateId,
        },
        by,
      );
    }
    const fresh = await getSdrSettings();
    return campaignView(
      {
        ...created,
        name: created.name ?? name,
        status,
        template_id: created.template_id ?? input.templateId,
      },
      fresh,
      new Map(),
    );
  });
}

export async function setCampaignStatus(
  campaignId: string,
  status: CampaignStatusSettable,
  by: string,
): Promise<CampaignView> {
  return withOperator(async (monaco, settings) => {
    const now = new Date();
    const stamp = now.toISOString().slice(0, 16);
    await dbStore.claim({
      key: ledgerKey.campaign(status, `${campaignId}:${stamp}`),
      kind: "campaign",
      lane: usedBy(settings, campaignId)[0] ?? "email_outbound",
      runId: `operator:${randomUUID()}`,
      ptDate: ptDateOf(now),
      status: "pending",
      campaignId,
      reasonCode: status,
    });
    let updated: MonacoCampaign;
    try {
      updated = await monaco.setCampaignStatus(campaignId, status);
    } catch (error) {
      await dbStore.update(
        ledgerKey.campaign(status, `${campaignId}:${stamp}`),
        { status: "failed" },
      );
      throw monacoFailure(error);
    }
    await dbStore.update(ledgerKey.campaign(status, `${campaignId}:${stamp}`), {
      status: "done",
    });
    await db.sdrSettings.update({
      where: { id: "singleton" },
      data: { updatedByEmail: by },
    });
    return campaignView(updated, settings, new Map());
  });
}

// Point an outbound lane at an existing campaign. The template must match
// the lane's channel; the email lane also takes the template id, which its
// daily count is keyed on.
export async function assignCampaign(
  lane: OutboundLane,
  campaignId: string,
  by: string,
): Promise<CampaignView> {
  return withOperator(async (monaco) => {
    let campaign: MonacoCampaign;
    try {
      campaign = await monaco.getCampaign(campaignId);
    } catch (error) {
      throw monacoFailure(error);
    }
    if (!campaign.template_id) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "Monaco did not say which template this campaign uses. Paste the ids under Settings instead.",
      });
    }
    assertChannel(lane, await channelOfTemplate(monaco, campaign.template_id));
    await pointLaneAt(
      lane,
      {
        id: campaign.id,
        name: campaign.name ?? null,
        templateId: campaign.template_id,
      },
      by,
    );
    const fresh = await getSdrSettings();
    return campaignView(campaign, fresh, new Map());
  });
}
