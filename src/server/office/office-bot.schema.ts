import { z } from "zod";

// One desk on the Bot Office floor (docs/bot-office.md). App bots are built
// per request from this app's own rows (chats, schedules, Assistant sources,
// Radar); feed bots come from an outside platform's pushed snapshot.

export const OFFICE_STATUSES = [
  "working",
  "idle",
  "waiting",
  "blocked",
  "offline",
  "unknown",
] as const;
export const officeBotStatus = z.enum(OFFICE_STATUSES);
export type OfficeBotStatus = z.infer<typeof officeBotStatus>;

export const officeWaitItem = z.object({
  item: z.string(),
  since: z.string().nullable(),
});
export type OfficeWaitItem = z.infer<typeof officeWaitItem>;

export const officeActivity = z.object({
  at: z.string().nullable(),
  text: z.string(),
});
export type OfficeActivity = z.infer<typeof officeActivity>;

// What the desk's detail panel can do. Feed bots have none: their commands
// go through the platform they live on.
export const officeBotAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("chat"), conversationId: z.string() }),
  z.object({
    kind: z.literal("schedule"),
    jobId: z.string(),
    enabled: z.boolean(),
  }),
  z.object({ kind: z.literal("link"), href: z.string(), label: z.string() }),
  // Make this model the chat model and open the chat.
  z.object({ kind: z.literal("model"), modelId: z.string() }),
]);
export type OfficeBotAction = z.infer<typeof officeBotAction>;

// What stands on the floor for this bot: an avatar at a desk, a file
// cabinet (a scheduled task) or a data rack (an Assistant source).
export const officeBotKind = z.enum(["agent", "schedule", "source"]);
export type OfficeBotKind = z.infer<typeof officeBotKind>;

export const officeBot = z.object({
  id: z.string(),
  source: z.enum(["app", "feed"]),
  kind: officeBotKind,
  name: z.string(),
  team: z.string(),
  role: z.string().nullable(),
  status: officeBotStatus,
  currentTask: z.string().nullable(),
  lastActiveAt: z.string().nullable(),
  waitingOn: z.array(officeWaitItem),
  recentActivity: z.array(officeActivity),
  action: officeBotAction.nullable(),
});
export type OfficeBot = z.infer<typeof officeBot>;

export const officeUsage = z.object({
  plan: z.string().nullable(),
  usedPercent: z.number().nullable(),
  resetsAt: z.string().nullable(),
  topConsumers: z.array(z.object({ name: z.string(), share: z.string() })),
});
export type OfficeUsage = z.infer<typeof officeUsage>;

// The normalized snapshot an OfficeFeed row stores (validated again on read).
export const officeFeedSnapshot = z.object({
  generatedAt: z.string().nullable(),
  usage: officeUsage.nullable(),
  bots: z.array(officeBot),
});
export type OfficeFeedSnapshot = z.infer<typeof officeFeedSnapshot>;
