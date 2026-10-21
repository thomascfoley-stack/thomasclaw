import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  consent: vi.fn(),
  sources: vi.fn(),
  resolve: vi.fn(),
  generate:
    vi.fn<
      (args: {
        system: string;
        messages: { role: string; content: string }[];
      }) => Promise<{ text: string }>
    >(),
}));
vi.mock("./consent", () => ({ getPrepConsent: mocks.consent }));
vi.mock("./sources", () => ({ gatherPrepSources: mocks.sources }));
vi.mock("~/server/api/routers/trustclaw/agent/resolve-model", () => ({
  resolveAgentModel: mocks.resolve,
}));
vi.mock("ai", () => ({ generateText: mocks.generate }));
import { TRPCError } from "@trpc/server";
import { getMeetingPrep } from "./get-meeting-prep";
import type { PrepSources } from "./sources";

function sources(): PrepSources {
  return {
    generatedAt: "2026-10-21T18:00:00.000Z",
    timezone: "UTC",
    windowStart: "2026-10-21T00:00:00.000Z",
    windowEnd: "2026-10-22T00:00:00.000Z",
    events: {
      status: "ready",
      notice: null,
      items: [
        {
          id: "event-1",
          title: "Roadmap sync",
          start: "2026-10-21T10:00:00.000Z",
          end: "2026-10-21T11:00:00.000Z",
          allDay: false,
          url: "https://calendar.google.com/calendar/event?eid=one",
          description: "Agenda: pricing",
          location: "",
          organizer: null,
          attendees: [{ name: "Sam", email: "sam@example.com" }],
        },
        {
          id: "event-2",
          title: "Lunch",
          start: "2026-10-21T12:00:00.000Z",
          end: "2026-10-21T13:00:00.000Z",
          allDay: false,
          url: null,
          description: "",
          location: "",
          organizer: null,
          attendees: [],
        },
      ],
    },
    mail: {
      status: "ready",
      notice: null,
      items: [
        {
          id: "abc123",
          subject: "Re: Roadmap",
          from: "sam@example.com",
          date: null,
          excerpt: "Can we cover pricing?",
          url: "https://mail.google.com/mail/u/?authuser=me%40example.com#all/abc123",
          eventIds: ["event-1"],
        },
      ],
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.consent.mockResolvedValue({
    instanceId: "instance_a",
    currentModel: "house/kimi-k3",
    granted: { at: "2026-10-21T10:00:00.000Z", model: "house/kimi-k3" },
    active: true,
  });
  mocks.sources.mockResolvedValue(sources());
  mocks.resolve.mockResolvedValue({ id: "fake-model" });
  mocks.generate.mockResolvedValue({
    text: JSON.stringify({
      events: [
        {
          eventId: "event-1",
          summary: "Pricing is on the agenda.",
          points: [
            {
              text: "Sam asked to cover pricing.",
              sources: ["abc123", "abc123"],
            },
            {
              text: "See the agenda.",
              sources: ["event-1", "https://evil.example"],
            },
            { text: "Made up.", sources: ["zzz"] },
            { text: "Also made up.", sources: [] },
          ],
        },
        { eventId: "not-today", summary: "ignored", points: [] },
      ],
    }),
  });
});

describe("getMeetingPrep", () => {
  it("refuses without active consent and touches neither sources nor a model", async () => {
    mocks.consent.mockResolvedValue({
      instanceId: "instance_a",
      currentModel: "claude-sonnet-5-5",
      granted: { at: "2026-10-21T10:00:00.000Z", model: "house/kimi-k3" },
      active: false,
    });
    await expect(getMeetingPrep("user_a")).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.sources).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("fails closed on the model before reading any source", async () => {
    mocks.resolve.mockRejectedValue(
      new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Add your Anthropic API key",
      }),
    );
    await expect(getMeetingPrep("user_a")).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(mocks.resolve).toHaveBeenCalledWith("instance_a", "house/kimi-k3");
    expect(mocks.sources).not.toHaveBeenCalled();
  });

  it("sends sources only as quoted data in the user message and binds citations server-side", async () => {
    const result = await getMeetingPrep("user_a");
    const call = mocks.generate.mock.calls[0]?.[0];
    expect(call?.system).not.toContain("Roadmap");
    expect(call?.system).not.toContain("pricing");
    expect(call?.messages).toHaveLength(1);
    expect(call?.messages[0]?.content).toContain("<sources>");
    expect(call?.messages[0]?.content).toContain("Can we cover pricing?");
    expect(result).toMatchObject({
      model: "house/kimi-k3",
      consentGrantedAt: "2026-10-21T10:00:00.000Z",
      modelCalled: true,
      dropped: 2,
      events: { status: "ready", count: 2 },
      mail: { status: "ready", count: 1 },
      tainted: true,
    });
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      event: { id: "event-1", title: "Roadmap sync" },
      summary: "Pricing is on the agenda.",
      tainted: true,
    });
    expect(result.items[0]?.points).toEqual([
      {
        text: "Sam asked to cover pricing.",
        sources: [
          {
            kind: "message",
            id: "abc123",
            label: "Re: Roadmap",
            url: "https://mail.google.com/mail/u/?authuser=me%40example.com#all/abc123",
            tainted: true,
          },
        ],
      },
      {
        text: "See the agenda.",
        sources: [
          {
            kind: "event",
            id: "event-1",
            label: "Roadmap sync",
            url: "https://calendar.google.com/calendar/event?eid=one",
            tainted: true,
          },
        ],
      },
    ]);
    expect(result.items[1]).toMatchObject({
      event: { id: "event-2" },
      summary: "",
      points: [],
    });
    expect(JSON.stringify(result)).not.toContain("evil.example");
    expect(JSON.stringify(result)).not.toContain("not-today");
  });

  it("makes no model call when there is nothing to prepare", async () => {
    const empty = sources();
    empty.events.items = [];
    mocks.sources.mockResolvedValue(empty);
    const result = await getMeetingPrep("user_a");
    expect(result).toMatchObject({ modelCalled: false, items: [], dropped: 0 });
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("reports an unusable or failed model response without echoing it", async () => {
    mocks.generate.mockResolvedValue({
      text: "Sure, here you go: secret-token",
    });
    await expect(getMeetingPrep("user_a")).rejects.toMatchObject({
      code: "BAD_GATEWAY",
    });
    mocks.generate.mockRejectedValue(new Error("provider said secret-token"));
    const error = await getMeetingPrep("user_a").catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "BAD_GATEWAY" });
    expect(String((error as Error).message)).not.toContain("secret-token");
  });
});
