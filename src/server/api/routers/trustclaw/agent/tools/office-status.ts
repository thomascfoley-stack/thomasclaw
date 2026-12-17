import { zodSchema } from "ai";
import type { Tool } from "ai";
import { db } from "~/server/clients/db";
import { loadOfficeForInstance } from "~/server/office/load-office";
import type { OnChatsRead } from "../space-read-since";
import {
  officeStatusSchema,
  type OfficeStatusInput,
} from "./office-status.schema";

// The Bot Office floor as data: every agent the user runs (this app's chats,
// schedules, Assistant sources and Radar, plus a connected platform's bots
// such as Grok Bot) with what each is doing and what waits on the user.
export function createOfficeStatusTool(
  instanceId: string,
  onChatsRead?: OnChatsRead,
): Tool<OfficeStatusInput, Record<string, unknown>> {
  return {
    description:
      "See what every one of the user's agents is doing right now (the Bot Office floor): this app's chat threads, scheduled tasks, Assistant sources and Radar, plus bots from a connected platform like Grok Bot. Returns each bot's team, status (working, idle, waiting on the user, blocked, offline), current task, last active time and the items waiting on the user. Use it for 'what is everyone working on', 'what is waiting on me' or 'what is <bot> doing'.",
    inputSchema: zodSchema(officeStatusSchema),
    execute: async ({ team, status, includeActivity }) => {
      const office = await loadOfficeForInstance(instanceId);
      if (!office) return { error: "No agent instance for this user" };
      const wantTeam = team?.trim().toLowerCase();
      const bots = office.bots.filter(
        (b) =>
          (!wantTeam || b.team.toLowerCase() === wantTeam) &&
          (!status || b.status === status),
      );
      // The chats whose words are in there: an agent's own, and for what the
      // other scheduled tasks reported the one they share (run-single-job.ts).
      const shown = new Set(bots.map((b) => b.belongsTo?.id ?? b.id));
      const chats = office.bots.flatMap((b) =>
        shown.has(b.id) && b.action?.kind === "chat"
          ? [b.action.conversationId]
          : [],
      );
      const tasks =
        includeActivity &&
        bots.some((b) => b.action?.kind === "schedule" && !b.belongsTo)
          ? await db.conversation.findMany({
              where: { instanceId, title: "Scheduled tasks" },
              select: { id: true },
            })
          : [];
      const count = (s: string) =>
        office.bots.filter((b) => b.status === s).length;
      return {
        ...(await onChatsRead?.([...chats, ...tasks.map((chat) => chat.id)])),
        asOf: office.now,
        totals: {
          bots: office.bots.length,
          working: count("working"),
          waitingOnYou: count("waiting"),
          blocked: count("blocked"),
          itemsWaitingOnYou: office.bots.reduce(
            (n, b) => n + b.waitingOn.length,
            0,
          ),
        },
        feed: office.feed
          ? {
              name: office.feed.name,
              lastPushAt: office.feed.receivedAt,
              snapshotAt: office.feed.generatedAt,
            }
          : null,
        teams: [...new Set(office.bots.map((b) => b.team))],
        bots: bots.map((b) => ({
          name: b.name,
          team: b.team,
          source: b.source === "feed" ? (office.feed?.name ?? "feed") : "app",
          kind: b.kind,
          role: b.role,
          status: b.status,
          currentTask: b.currentTask,
          lastActiveAt: b.lastActiveAt,
          waitingOnYou: b.waitingOn,
          ...(includeActivity
            ? { recentActivity: b.recentActivity.slice(0, 3) }
            : {}),
        })),
      };
    },
  };
}
