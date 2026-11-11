import { beforeEach, describe, expect, it, vi } from "vitest";

type Source = {
  id: string;
  type: string;
  title: string;
  text: string;
  timestamp: string;
  url?: string;
  additionalMetadata?: Record<string, string>;
};
const hydra = vi.hoisted(() => ({
  configured: true,
  ingest: vi.fn<(a: { collection: string; source: Source }) => Promise<unknown>>(),
  db: { composioClawInstance: { findUnique: vi.fn() } },
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => hydra.configured,
  hydraCollectionFor: (id: string) => `col_${id}`,
  hydraIngestTextDocument: hydra.ingest,
}));
vi.mock("~/server/clients/db", () => ({ db: hydra.db }));

import {
  recordActivity,
  recordActivityForUser,
  recordTurn,
  renderTurn,
} from "./activity-memory";

const at = new Date("2026-10-21T09:30:00Z");

async function flush() {
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  vi.clearAllMocks();
  hydra.configured = true;
  hydra.ingest.mockResolvedValue({ id: "x", status: "queued" });
});

describe("renderTurn", () => {
  it("writes the turn as prose with the tools the agent used", () => {
    const { title, text } = renderTurn({
      conversationTitle: "Trip planning",
      source: "web",
      userText: "Book me a table for Friday",
      at,
      parts: [
        {
          type: "dynamic-tool",
          toolName: "GOOGLECALENDAR_FIND_EVENT",
          input: { day: "friday" },
          output: { events: [] },
        },
        { type: "text", text: "Friday is free. Which restaurant?" },
      ],
    });
    expect(title).toBe("Trip planning (2026-10-21 09:30 UTC)");
    expect(text).toContain('Conversation "Trip planning" via web chat, 2026-10-21 09:30 UTC.');
    expect(text).toContain("User: Book me a table for Friday");
    expect(text).toContain("Assistant: Friday is free. Which restaurant?");
    expect(text).toContain(
      'Tools the assistant used (1):\n- GOOGLECALENDAR_FIND_EVENT: input {"day":"friday"}; result {"events":[]}',
    );
  });

  it("bounds a huge tool result so one read cannot swallow the turn", () => {
    const { text } = renderTurn({
      conversationTitle: null,
      source: "telegram",
      userText: "Read my inbox",
      at,
      parts: [
        {
          type: "dynamic-tool",
          toolName: "GMAIL_FETCH_EMAILS",
          input: {},
          output: { body: "x".repeat(50_000) },
        },
      ],
    });
    expect(text.length).toBeLessThan(3_000);
    expect(text).toContain('Conversation "Chat" via Telegram');
    expect(text).toContain("Assistant: (no text reply)");
  });
});

describe("recordTurn", () => {
  it("upserts one document per assistant message in the user's collection", async () => {
    await recordTurn({
      instanceId: "inst_1",
      conversationId: "conv_1",
      conversationTitle: "Chat",
      assistantMessageId: "msg_9",
      source: "cron",
      userText: "Daily digest",
      parts: [{ type: "text", text: "Here is your digest." }],
      at,
    });
    expect(hydra.ingest).toHaveBeenCalledTimes(1);
    const { collection, source } = hydra.ingest.mock.calls[0]![0];
    expect(collection).toBe("col_inst_1");
    expect(source.id).toBe("turn_msg_9");
    expect(source.type).toBe("conversation_turn");
    expect(source.additionalMetadata).toEqual({
      entity: "turn",
      source: "cron",
      conversation: "conv_1",
    });
  });

  it("tags everyone the turn names by email", async () => {
    await recordTurn({
      instanceId: "inst_1",
      conversationId: "conv_1",
      conversationTitle: "Chat",
      assistantMessageId: "msg_2",
      source: "web",
      userText: "Email Sam <Sam+x@acme.example> and priya@acme.example",
      parts: [{ type: "text", text: "Done, sent to sam@acme.example." }],
      at,
    });
    expect(hydra.ingest.mock.calls[0]![0].source.additionalMetadata).toMatchObject({
      people: "sam@acme.example,priya@acme.example",
    });
  });

  it("never throws when HydraDB fails", async () => {
    hydra.ingest.mockRejectedValue(new Error("down"));
    await expect(
      recordTurn({
        instanceId: "inst_1",
        conversationId: "conv_1",
        conversationTitle: null,
        assistantMessageId: "msg_1",
        source: "web",
        userText: "hi",
        parts: [],
      }),
    ).resolves.toBeUndefined();
  });

  it("logs a turn HydraDB accepted the request for but refused", async () => {
    hydra.ingest.mockResolvedValueOnce({
      id: "turn_m9",
      status: "failed",
      error: "no readable text",
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await recordTurn({
      instanceId: "inst1",
      conversationId: "c1",
      conversationTitle: null,
      assistantMessageId: "m9",
      source: "web",
      userText: "hi",
      parts: [{ type: "text", text: "hello" }],
      at,
    });
    expect(logged).toHaveBeenCalledWith(
      expect.stringMatching(/refused turn m9 for inst1: no readable text/),
    );
    logged.mockRestore();
  });

  it("is a no-op without HydraDB", async () => {
    hydra.configured = false;
    await recordTurn({
      instanceId: "inst_1",
      conversationId: "conv_1",
      conversationTitle: null,
      assistantMessageId: "msg_1",
      source: "web",
      userText: "hi",
      parts: [],
    });
    expect(hydra.ingest).not.toHaveBeenCalled();
  });
});

describe("recordActivity", () => {
  it("stores an app event with a stable id when a key is given", async () => {
    recordActivity("inst_1", {
      kind: "skill",
      key: "skill_abc",
      title: 'Created skill "Weekly report"',
      text: "When to use: every Monday",
      at,
    });
    await flush();
    const { collection, source } = hydra.ingest.mock.calls[0]![0];
    expect(collection).toBe("col_inst_1");
    expect(source).toMatchObject({
      id: "act_skill_abc",
      type: "app_activity",
      title: 'Created skill "Weekly report"',
      additionalMetadata: { entity: "activity", kind: "skill" },
    });
    expect(source.text).toBe(
      '2026-10-21 09:30 UTC - Created skill "Weekly report".\nWhen to use: every Monday',
    );
  });

  it("gives keyless events a fresh id each time", async () => {
    recordActivity("inst_1", { kind: "memory", title: "Deleted a memory" });
    recordActivity("inst_1", { kind: "memory", title: "Deleted a memory" });
    await flush();
    const ids = hydra.ingest.mock.calls.map((c) => c[0].source.id);
    expect(ids[0]).toMatch(/^act_/);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("resolves the instance for a user id", async () => {
    hydra.db.composioClawInstance.findUnique.mockResolvedValue({ id: "inst_7" });
    recordActivityForUser("user_1", { kind: "radar", title: "Radar: sent email" });
    await flush();
    await flush();
    expect(hydra.ingest.mock.calls[0]![0].collection).toBe("col_inst_7");
  });

  it("swallows failures", async () => {
    hydra.ingest.mockRejectedValue(new Error("down"));
    expect(() =>
      recordActivity("inst_1", { kind: "settings", title: "Changed settings" }),
    ).not.toThrow();
    await flush();
  });
});
