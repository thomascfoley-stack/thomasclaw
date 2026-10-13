import "server-only";

// Slack transport for the Competitor Deal Radar, through Composio's
// SLACK_SEND_MESSAGE tool run as the sender's connected Slack account.
// The call is NOT idempotent: this module never retries. Callers own the
// claim / sending-marker / confirm protocol (docs/competitor-radar.md 3.9).
import {
  ComposioConnectedAccountNotFoundError,
  ComposioError,
  ComposioNoAPIKeyError,
  ComposioToolNotFoundError,
  ComposioToolVersionRequiredError,
} from "@composio/core";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getComposioForUser } from "~/server/clients/composio";
import { RADAR_PUBLISH } from "~/server/radar/config";

export type SlackText = {
  type: "plain_text" | "mrkdwn";
  text: string;
  emoji?: boolean;
  // mrkdwn only: true turns off Slack's auto-linking of bare URLs, #channel
  // names and mentions, so scraped LinkedIn text never becomes a live link.
  // Explicit <url|label> links still render.
  verbatim?: boolean;
};

export type SlackBlock =
  | {
      type: "header";
      text: { type: "plain_text"; text: string; emoji?: boolean };
    }
  | { type: "section"; text: SlackText; block_id?: string }
  | { type: "context"; elements: SlackText[] }
  | { type: "divider" };

export type SlackMessage = { fallbackText: string; blocks: SlackBlock[] };

export const SLACK_LIMITS = {
  maxBlocks: 50,
  maxMessageChars: 4000,
  sectionText: 3000,
  headerText: 150,
  contextElements: 10,
  fallbackText: 300,
} as const;

function blockChars(block: SlackBlock): number {
  switch (block.type) {
    case "header":
    case "section":
      return block.text.text.length;
    case "context":
      return block.elements.reduce((sum, el) => sum + el.text.length, 0);
    case "divider":
      return 0;
  }
}

export function messageCharCount(m: SlackMessage): number {
  return (
    m.fallbackText.length +
    m.blocks.reduce((sum, block) => sum + blockChars(block), 0)
  );
}

export function validateSlackMessage(m: SlackMessage): string | null {
  if (m.blocks.length === 0) return "no_blocks";
  if (m.blocks.length > SLACK_LIMITS.maxBlocks) return "too_many_blocks";
  if (!m.fallbackText.trim()) return "empty_fallback_text";
  if (m.fallbackText.length > SLACK_LIMITS.fallbackText) {
    return "fallback_text_too_long";
  }
  for (const block of m.blocks) {
    if (block.type === "header") {
      if (!block.text.text.trim()) return "empty_header_text";
      if (block.text.text.length > SLACK_LIMITS.headerText) {
        return "header_text_too_long";
      }
    } else if (block.type === "section") {
      if (!block.text.text.trim()) return "empty_section_text";
      if (block.text.text.length > SLACK_LIMITS.sectionText) {
        return "section_text_too_long";
      }
    } else if (block.type === "context") {
      if (block.elements.length === 0) return "empty_context";
      if (block.elements.length > SLACK_LIMITS.contextElements) {
        return "too_many_context_elements";
      }
    }
  }
  if (messageCharCount(m) > SLACK_LIMITS.maxMessageChars) {
    return "message_too_long";
  }
  return null;
}

export type SlackDelivery = "not_delivered" | "unknown";

export class RadarSlackError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly delivery: SlackDelivery,
  ) {
    super(message);
    this.name = "RadarSlackError";
  }
}

// Slack refused the call: nothing was posted.
export const SLACK_DEFINITE_ERRORS: ReadonlySet<string> = new Set([
  "channel_not_found",
  "not_in_channel",
  "is_archived",
  "invalid_auth",
  "not_authed",
  "token_revoked",
  "token_expired",
  "account_inactive",
  "missing_scope",
  "no_permission",
  "restricted_action",
  "ratelimited",
  "rate_limited",
  "invalid_blocks",
  "invalid_blocks_format",
  "msg_too_long",
  "no_text",
  "invalid_arguments",
]);

export function classifyComposioFailure(error: string | null): {
  code: string;
  delivery: SlackDelivery;
} {
  const text = (error ?? "").toLowerCase();
  // Longest codes first, so "invalid_blocks_format" wins over "invalid_blocks".
  const codes = [...SLACK_DEFINITE_ERRORS].sort((a, b) => b.length - a.length);
  const known = codes.find((code) => text.includes(code));
  if (known) return { code: known, delivery: "not_delivered" };
  if (/no connected account|connection not found/i.test(text)) {
    return { code: "sender_unavailable", delivery: "not_delivered" };
  }
  return { code: "unrecognised", delivery: "unknown" };
}

export type RadarSlackSender = { appUserId: string; channelId: string };

// Dev tooling only (scripts/radar-smoke.ts): when a sink is set, a valid
// message is handed to it instead of Composio and counts as delivered. Never
// set by the app.
export type RadarSlackDryRunSink = (
  sender: RadarSlackSender,
  m: SlackMessage,
) => void;

let dryRunSink: RadarSlackDryRunSink | null = null;

export function setRadarSlackDryRun(sink: RadarSlackDryRunSink | null): void {
  dryRunSink = sink;
}

const slackSendData = z
  .object({
    ts: z.string().nullish(),
    message: z.object({ ts: z.string().nullish() }).passthrough().nullish(),
  })
  .passthrough();

class SendTimeoutError extends Error {
  constructor() {
    super("timeout");
    this.name = "SendTimeoutError";
  }
}

function fail(code: string, delivery: SlackDelivery): RadarSlackError {
  console.warn(`[radar] slack ${code} ${delivery}`);
  return new RadarSlackError(
    `Slack message ${delivery === "unknown" ? "outcome unknown" : "not delivered"}: ${code}`,
    code,
    delivery,
  );
}

function classifyThrown(error: Error): {
  code: string;
  delivery: SlackDelivery;
} {
  if (error instanceof SendTimeoutError) {
    return { code: "timeout", delivery: "unknown" };
  }
  if (
    error instanceof ComposioConnectedAccountNotFoundError ||
    error instanceof ComposioNoAPIKeyError
  ) {
    return { code: "sender_unavailable", delivery: "not_delivered" };
  }
  if (error instanceof ComposioToolNotFoundError) {
    return { code: "composio_tool_not_found", delivery: "not_delivered" };
  }
  if (error instanceof ComposioToolVersionRequiredError) {
    return {
      code: "composio_tool_version_required",
      delivery: "not_delivered",
    };
  }
  if (error instanceof ComposioError) {
    return { code: "composio_error", delivery: "unknown" };
  }
  return { code: "network", delivery: "unknown" };
}

export async function sendRadarSlackMessage(
  sender: RadarSlackSender,
  m: SlackMessage,
  o?: { timeoutMs?: number },
): Promise<{ ts: string | null }> {
  const invalid = validateSlackMessage(m);
  if (invalid) {
    console.warn(`[radar] slack invalid_local not_delivered (${invalid})`);
    throw new RadarSlackError(
      `Slack message rejected locally: ${invalid}`,
      "invalid_local",
      "not_delivered",
    );
  }

  if (dryRunSink) {
    dryRunSink(sender, m);
    return { ts: null };
  }

  let context: Awaited<ReturnType<typeof getComposioForUser>>;
  try {
    context = await getComposioForUser(sender.appUserId);
  } catch {
    throw fail("sender_unavailable", "not_delivered");
  }

  const timeoutMs = o?.timeoutMs ?? RADAR_PUBLISH.sendTimeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SendTimeoutError()), timeoutMs);
  });

  let result: Awaited<ReturnType<typeof context.client.tools.execute>>;
  try {
    result = await Promise.race([
      context.client.tools.execute("SLACK_SEND_MESSAGE", {
        userId: context.composioUserId,
        arguments: {
          channel: sender.channelId,
          blocks: m.blocks,
          fallback_text: m.fallbackText,
        },
        dangerouslySkipVersionCheck: true,
      }),
      timeout,
    ]);
  } catch (error) {
    const { code, delivery } = classifyThrown(
      error instanceof Error ? error : new Error("non-error thrown"),
    );
    throw fail(code, delivery);
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (result.successful) {
    const parsed = slackSendData.safeParse(result.data);
    const ts = parsed.success
      ? (parsed.data.ts ?? parsed.data.message?.ts ?? null)
      : null;
    return { ts };
  }

  const { code, delivery } = classifyComposioFailure(result.error);
  throw fail(code, delivery);
}

export async function checkSlackConnection(
  appUserId: string,
): Promise<{ connected: boolean; reason: string | null }> {
  let context: Awaited<ReturnType<typeof getComposioForUser>>;
  try {
    context = await getComposioForUser(appUserId);
  } catch (error) {
    const reason =
      error instanceof TRPCError && error.code === "NOT_FOUND"
        ? "no_instance"
        : "composio_error";
    return { connected: false, reason };
  }
  try {
    const accounts = await context.client.connectedAccounts.list({
      userIds: [context.composioUserId],
      toolkitSlugs: ["slack"],
    });
    const active = accounts.items.some((a) => a.status === "ACTIVE");
    return active
      ? { connected: true, reason: null }
      : { connected: false, reason: "no_connection" };
  } catch {
    return { connected: false, reason: "composio_error" };
  }
}
