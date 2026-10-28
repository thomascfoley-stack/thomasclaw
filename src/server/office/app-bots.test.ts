import { describe, expect, it } from "vitest";
import {
  chatBot,
  cronBot,
  isChatDesk,
  messageText,
  radarDrafterBot,
  radarScannerBot,
  sourceBot,
  type OfficeConversationRow,
  type OfficeCronJobRow,
  type OfficeMessageRow,
  type OfficeScanRow,
  type OfficeSourceRow,
} from "./app-bots";

const now = new Date("2026-10-27T20:00:00Z");
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

function conversation(
  overrides: Partial<OfficeConversationRow> = {},
): OfficeConversationRow {
  return {
    id: "c1",
    title: "Pricing research",
    kind: "chat",
    activeRunStartedAt: null,
    lastMessageAt: minutesAgo(30),
    ...overrides,
  };
}

function message(
  role: "user" | "assistant",
  text: string,
  minutes: number,
): OfficeMessageRow {
  return {
    conversationId: "c1",
    role,
    source: "web",
    content: [{ type: "text", text }],
    createdAt: minutesAgo(minutes),
  };
}

function job(overrides: Partial<OfficeCronJobRow> = {}): OfficeCronJobRow {
  return {
    id: "j1",
    kind: "agent",
    expression: "0 9 * * 1-5",
    prompt: "Summarize my inbox\nand flag anything urgent",
    timezone: "America/Los_Angeles",
    enabled: true,
    lastRunAt: minutesAgo(120),
    nextRunAt: new Date("2026-10-28T16:00:00Z"),
    lastError: null,
    consecutiveFailures: 0,
    runs: [],
    ...overrides,
  };
}

describe("messageText", () => {
  it("joins text parts and skips tool parts", () => {
    expect(
      messageText([
        { type: "text", text: "Found" },
        { type: "tool-call", toolName: "x" },
        { type: "text", text: "three  leads" },
      ]),
    ).toBe("Found three leads");
  });

  it("hides internal prompts", () => {
    expect(
      messageText([{ type: "text", text: "<radar-draft-request>" }]),
    ).toBeNull();
    expect(
      messageText([
        { type: "text", text: "[Automatic continuation: keep going]" },
      ]),
    ).toBeNull();
  });
});

describe("chatBot", () => {
  it("is working while its run claim is fresh, on the latest user ask", () => {
    const bot = chatBot(
      conversation({ activeRunStartedAt: minutesAgo(1) }),
      [message("user", "Compare Acme and Globex pricing", 1)],
      now,
    );
    expect(bot.status).toBe("working");
    expect(bot.currentTask).toBe("Working on: Compare Acme and Globex pricing");
    expect(bot.action).toEqual({ kind: "chat", conversationId: "c1" });
  });

  it("treats a stale claim as idle and shows the last reply", () => {
    const bot = chatBot(
      conversation({ activeRunStartedAt: minutesAgo(30) }),
      [
        message("user", "Compare pricing", 32),
        message("assistant", "Acme is cheaper", 31),
      ],
      now,
    );
    expect(bot.status).toBe("idle");
    expect(bot.currentTask).toBe("Acme is cheaper");
    expect(bot.recentActivity.map((a) => a.text)).toEqual([
      "Acme is cheaper",
      "You: Compare pricing",
    ]);
  });

  it("files the Assistant thread under the Assistant room", () => {
    const bot = chatBot(conversation({ kind: "assistant" }), [], now, {
      assistantThread: true,
    });
    expect(bot.team).toBe("Assistant");
    expect(bot.action).toEqual({
      kind: "link",
      href: "/dashboard/assistant",
      label: "Open Assistant",
    });
  });
});

describe("isChatDesk", () => {
  it("leaves the schedule and Radar threads out of Chats", () => {
    expect(isChatDesk(conversation())).toBe(true);
    expect(isChatDesk(conversation({ title: "Scheduled tasks" }))).toBe(false);
    expect(isChatDesk(conversation({ title: "Radar · Acme" }))).toBe(false);
    expect(isChatDesk(conversation({ kind: "assistant" }))).toBe(false);
  });
});

describe("cronBot", () => {
  it("names the task from the prompt's first line and shows the next run", () => {
    const bot = cronBot(job(), now);
    expect(bot.name).toBe("Summarize my inbox");
    expect(bot.status).toBe("idle");
    expect(bot.role).toBe(
      "Next run Wed Oct 28, 9:00 AM PDT · runs on 0 9 * * 1-5",
    );
    expect(bot.action).toEqual({
      kind: "schedule",
      jobId: "j1",
      enabled: true,
    });
  });

  it("is working while a fresh run is open", () => {
    const bot = cronBot(
      job({
        runs: [
          {
            status: "running",
            trigger: "manual",
            startedAt: minutesAgo(2),
            finishedAt: null,
            error: null,
            resultText: null,
          },
        ],
      }),
      now,
    );
    expect(bot.status).toBe("working");
    expect(bot.recentActivity[0]?.text).toBe("Started a manual run");
  });

  it("is blocked and waiting on the user once auto-paused", () => {
    const bot = cronBot(
      job({
        enabled: false,
        consecutiveFailures: 3,
        lastError: "Gmail not connected",
        runs: [
          {
            status: "failed",
            trigger: "schedule",
            startedAt: minutesAgo(60),
            finishedAt: minutesAgo(59),
            error: "Gmail not connected",
            resultText: null,
          },
        ],
      }),
      now,
    );
    expect(bot.status).toBe("blocked");
    expect(bot.waitingOn[0]?.item).toBe(
      "Paused after 3 failed runs: Gmail not connected. Fix it, then resume.",
    );
  });

  it("is offline when paused by hand, and the daily brief joins the Assistant", () => {
    expect(cronBot(job({ enabled: false }), now).status).toBe("offline");
    const brief = cronBot(job({ kind: "assistant_brief" }), now);
    expect(brief.name).toBe("Daily brief");
    expect(brief.team).toBe("Assistant");
  });
});

describe("sourceBot", () => {
  const source: OfficeSourceRow = {
    id: "s1",
    kind: "gmail_mail",
    toolkitSlug: "gmail",
    status: "active",
    recordCount: 120,
    syncLockedAt: null,
    lastSyncStartedAt: minutesAgo(50),
    lastSyncedAt: minutesAgo(49),
    lastError: null,
    lastErrorAt: null,
    runs: [],
  };

  it("labels the kind and is idle when up to date", () => {
    const bot = sourceBot(source, now);
    expect(bot.name).toBe("Gmail mail");
    expect(bot.status).toBe("idle");
    expect(bot.currentTask).toBe("Up to date with 120 records");
  });

  it("is working while the sync claim is fresh", () => {
    expect(
      sourceBot({ ...source, syncLockedAt: minutesAgo(2) }, now).status,
    ).toBe("working");
  });

  it("asks for a reconnect when the connection was revoked", () => {
    const bot = sourceBot({ ...source, status: "revoked" }, now);
    expect(bot.status).toBe("blocked");
    expect(bot.waitingOn[0]?.item).toBe(
      "Reconnect Gmail mail in Assistant > Sources",
    );
  });

  it("is blocked when the last error is newer than the last good sync", () => {
    const bot = sourceBot(
      { ...source, lastError: "rate limited", lastErrorAt: minutesAgo(10) },
      now,
    );
    expect(bot.status).toBe("blocked");
    expect(bot.currentTask).toBe("Last sync failed: rate limited");
  });
});

describe("Radar bots", () => {
  const scan = (overrides: Partial<OfficeScanRow>): OfficeScanRow => ({
    id: "scan1",
    kind: "activity",
    trigger: "cron",
    status: "completed",
    statusChangedAt: minutesAgo(90),
    startedAt: minutesAgo(120),
    completedAt: minutesAgo(90),
    error: null,
    signalsInserted: 7,
    repsJoined: 0,
    repsDeparted: 0,
    ...overrides,
  });

  it("reports a running scan as working", () => {
    const bot = radarScannerBot(
      [
        scan({
          status: "running",
          statusChangedAt: minutesAgo(3),
          completedAt: null,
        }),
      ],
      now,
    );
    expect(bot.status).toBe("working");
  });

  it("asks the user to raise the Apify limit on a plan-limit refusal", () => {
    const bot = radarScannerBot(
      [scan({ status: "failed", error: "apify_plan_limit: 402" })],
      now,
    );
    expect(bot.status).toBe("blocked");
    expect(bot.waitingOn).toHaveLength(1);
  });

  it("puts drafts in the user's inbox and works while a draft run is live", () => {
    const actions = [
      {
        id: "a1",
        kind: "email_draft",
        status: "draft",
        summary: "Email to Jane at Acme",
        createdAt: minutesAgo(20),
        updatedAt: minutesAgo(20),
      },
    ];
    const waiting = radarDrafterBot(actions, [], now);
    expect(waiting.status).toBe("waiting");
    expect(waiting.waitingOn[0]?.item).toBe("Review: Email to Jane at Acme");

    const live = radarDrafterBot(
      actions,
      [
        conversation({
          title: "Radar · Acme",
          activeRunStartedAt: minutesAgo(1),
        }),
      ],
      now,
    );
    expect(live.status).toBe("working");
    expect(live.currentTask).toBe("Drafting for Acme");
  });
});
