import { beforeEach, describe, expect, it, vi } from "vitest";

interface FindManyArgs {
  where: Record<string, string | null>;
  orderBy: { startedAt: "desc" };
  take: number;
  select: { transcript: boolean };
}

const findMany = vi.fn<(args: FindManyArgs) => Promise<object[]>>();
vi.mock("~/server/clients/db", () => ({
  db: {
    officeSmokeBreak: {
      findMany: (args: FindManyArgs) => findMany(args),
    },
  },
}));

import { createSmokeBreakIdeasTool } from "./smoke-break-ideas";

const idea = {
  title: "Weekly churn digest",
  summary: "Send one email a week listing accounts that went quiet.",
  proposedBy: "Radar Bot",
  howItCameAbout: "Radar Bot pitched it, DeepSeek narrowed it to one email.",
  backers: ["DeepSeek"],
  pushback: null,
  nextStep: "List the quiet accounts from last month.",
};

const row = {
  dayKey: "2026-10-28",
  trigger: "schedule",
  status: "succeeded",
  startedAt: new Date("2026-10-28T09:00:00Z"),
  finishedAt: new Date("2026-10-28T09:04:00Z"),
  participants: [
    {
      id: "p1",
      name: "Radar Bot",
      team: "Radar",
      role: null,
      voice: "house/deepseek",
      self: false,
    },
  ],
  ideas: { mood: "Loud night.", ideas: [idea] },
  transcript: [
    {
      round: 1,
      speakerId: "p1",
      speaker: "Radar Bot",
      text: "x".repeat(1000),
      at: "2026-10-28T09:01:00Z",
    },
  ],
  emailTo: "owner@example.com",
  emailSentAt: new Date("2026-10-28T09:05:00Z"),
  emailError: null,
  error: null,
};

interface BreakView {
  transcript?: { text: string }[];
}

async function run(input: {
  dayKey?: string;
  limit?: number;
  includeTranscript?: boolean;
}): Promise<Record<string, object | string | null>> {
  const tool = createSmokeBreakIdeasTool("inst_1");
  if (!tool.execute) throw new Error("tool has no execute");
  const out = await tool.execute(
    { limit: 3, includeTranscript: false, ...input },
    { toolCallId: "call_1", messages: [] },
  );
  if (Symbol.asyncIterator in out) throw new Error("unexpected stream");
  return out as Record<string, object | string | null>;
}

function lastArgs(): FindManyArgs {
  const args = findMany.mock.calls.at(-1)?.[0];
  if (!args) throw new Error("findMany was not called");
  return args;
}

describe("smoke_break_ideas", () => {
  beforeEach(() => findMany.mockReset());

  it("reads only this instance's own smoke breaks, newest first", async () => {
    findMany.mockResolvedValue([row]);
    const result = await run({});
    const args = lastArgs();
    expect(args.where).toEqual({ instanceId: "inst_1", spaceId: null });
    expect(args.orderBy).toEqual({ startedAt: "desc" });
    expect(args.take).toBe(3);
    expect(args.select.transcript).toBe(false);
    expect(result).toMatchObject({
      breaks: [
        {
          dayKey: "2026-10-28",
          mood: "Loud night.",
          ideas: [idea],
          participants: ["Radar Bot"],
          email: { to: "owner@example.com", error: null },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("transcript");
  });

  it("filters by local date when asked", async () => {
    findMany.mockResolvedValue([]);
    const result = await run({ dayKey: "2026-10-27" });
    expect(lastArgs().where).toEqual({
      instanceId: "inst_1",
      spaceId: null,
      dayKey: "2026-10-27",
    });
    expect(result).toEqual({
      breaks: [],
      note: "No smoke break on 2026-10-27.",
    });
  });

  it("returns a bounded transcript only when asked", async () => {
    findMany.mockResolvedValue([row]);
    const result = await run({ includeTranscript: true });
    expect(lastArgs().select.transcript).toBe(true);
    const [first] = result.breaks as BreakView[];
    expect(first?.transcript?.[0]?.text).toHaveLength(600);
  });

  it("survives a row whose stored JSON no longer parses", async () => {
    findMany.mockResolvedValue([
      { ...row, ideas: { broken: true }, participants: "nope" },
    ]);
    const result = await run({});
    expect(result).toMatchObject({
      breaks: [{ mood: null, ideas: [], participants: [] }],
    });
  });
});
