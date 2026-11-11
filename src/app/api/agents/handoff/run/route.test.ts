import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  env: { CRON_SECRET: "cron-secret" as string | undefined },
  startHandoffSegment: vi.fn(),
}));

vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock(
  "~/server/api/routers/trustclaw/agent/handoff/run-handoff",
  () => ({ startHandoffSegment: mocks.startHandoffSegment }),
);

import { POST } from "./route";

function post(body: unknown, authorization = "Bearer cron-secret") {
  return POST(
    new Request("https://app.test/api/agents/handoff/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", authorization },
      body: JSON.stringify(body),
    }),
  );
}

const body = { handoffId: "h1", segment: 1 };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.CRON_SECRET = "cron-secret";
  mocks.startHandoffSegment.mockResolvedValue({
    kind: "run",
    run: vi.fn().mockResolvedValue(undefined),
  });
});

describe("POST /api/agents/handoff/run", () => {
  it("is closed to anyone without the server's bearer", async () => {
    expect((await post(body, "")).status).toBe(401);
    expect((await post(body, "Bearer wrong-secret")).status).toBe(401);
    expect(mocks.startHandoffSegment).not.toHaveBeenCalled();
  });

  it("refuses to run at all without a CRON_SECRET", async () => {
    mocks.env.CRON_SECRET = undefined;
    expect((await post(body, "Bearer undefined")).status).toBe(503);
    expect(mocks.startHandoffSegment).not.toHaveBeenCalled();
  });

  it("rejects a malformed request", async () => {
    expect((await post({ handoffId: "", segment: 1 })).status).toBe(400);
    expect((await post({ handoffId: "h1", segment: 0 })).status).toBe(400);
    expect(
      (await post({ handoffId: "h1", segment: 2, claimedAt: "yesterday" }))
        .status,
    ).toBe(400);
    expect(mocks.startHandoffSegment).not.toHaveBeenCalled();
  });

  it("answers 202 and does the work after the response", async () => {
    const res = await post(body);
    expect(res.status).toBe(202);
    expect(mocks.startHandoffSegment.mock.calls[0]?.[0]).toEqual(body);
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["not_found", 404],
    ["closed", 200],
    ["taken", 409],
  ])("maps %s to %i without starting work", async (kind, status) => {
    mocks.startHandoffSegment.mockResolvedValue({ kind });
    expect((await post(body)).status).toBe(status);
    expect(mocks.after).not.toHaveBeenCalled();
  });
});
