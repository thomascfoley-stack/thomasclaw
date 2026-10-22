import "server-only";
import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import { getComposioForUser } from "~/server/clients/composio";
import {
  channelList,
  nextCursor,
  slackChannelListSlugs,
} from "./adapters/slack";
import { createSourceReader, SourceReadError } from "./composio-reader";
import type {
  ListSlackChannelsOutput,
  SlackChannelOption,
} from "./sources.schema";

const PAGE = 200;
const MAX_PAGES = 5;
const BUDGET_MS = 25_000;

// Channels the enable dialog offers for a Slack source: the user's own
// connected account, public and private channels the token can see,
// archived ones left out. Bounded to a few pages; `truncated` says so.
export async function listSlackChannels(
  userId: string,
  connectedAccountId: string,
): Promise<ListSlackChannelsOutput> {
  const context = await getComposioForUser(userId);
  const accounts = await context.client.connectedAccounts.list({
    userIds: [context.composioUserId],
    toolkitSlugs: ["slack"],
  });
  const account = accounts.items.find((item) => item.id === connectedAccountId);
  if (!account) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "That connected account is not one of yours.",
    });
  }
  const reader = createSourceReader({
    context,
    accountId: account.id,
    allowedSlugs: slackChannelListSlugs,
    deadlineAt: Date.now() + BUDGET_MS,
  });
  const channels = new Map<string, SlackChannelOption>();
  let cursor: string | null = null;
  let truncated = false;
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const listing: z.infer<typeof channelList> = await reader.execute(
        "SLACK_LIST_ALL_CHANNELS",
        {
          types: "public_channel,private_channel",
          exclude_archived: true,
          limit: PAGE,
          ...(cursor ? { cursor } : {}),
        },
        channelList,
      );
      for (const channel of listing.channels ?? []) {
        if (!channel || channel.is_archived) continue;
        channels.set(channel.id, {
          id: channel.id,
          name: channel.name ?? channel.id,
          isPrivate: Boolean(channel.is_private),
          memberCount: channel.num_members ?? null,
        });
      }
      cursor = nextCursor(listing.response_metadata?.next_cursor);
      if (!cursor) break;
      if (page === MAX_PAGES - 1) truncated = true;
    }
  } catch (error) {
    if (error instanceof SourceReadError) {
      throw new TRPCError({
        code: error.code === "deadline" ? "TIMEOUT" : "BAD_GATEWAY",
        message: `Slack channels could not be listed: ${error.message}`,
      });
    }
    throw error;
  }
  return {
    channels: [...channels.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    truncated,
  };
}
