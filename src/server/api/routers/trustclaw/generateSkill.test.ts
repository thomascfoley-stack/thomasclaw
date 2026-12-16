import { beforeEach, describe, expect, it, vi } from "vitest";
import { APICallError } from "ai";
import { MockLanguageModelV3 } from "ai/test";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  resolveAgentModel: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("./agent/resolve-model", () => ({
  resolveAgentModel: mocks.resolveAgentModel,
}));
vi.mock("~/server/clients/db", () => ({
  db: { composioClawInstance: { findUnique: mocks.instanceFindUnique } },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { generateSkill } from "./generateSkill";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;
const caller = createCallerFactory(router({ generateSkill }))({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});
const draft = () =>
  caller.generateSkill({ description: "Write my weekly update" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.instanceFindUnique.mockResolvedValue({
    id: "inst_1",
    anthropicModel: "moonshot/kimi-k3",
  });
});

describe("generateSkill", () => {
  it("leaves the model room to think before it writes", async () => {
    const skill = {
      name: "Weekly update",
      whenToUse: "On Fridays",
      instructions: ["Collect the week's work"],
      requiredInputs: [],
    };
    const model = new MockLanguageModelV3({
      doGenerate: {
        content: [{ type: "text", text: JSON.stringify(skill) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      },
    });
    mocks.resolveAgentModel.mockResolvedValue(model);
    await expect(draft()).resolves.toEqual(skill);
    expect(model.doGenerateCalls[0]).toMatchObject({
      maxOutputTokens: 16_000,
      providerOptions: { openai: { reasoningEffort: "low" } },
    });
  });

  it("only says to rephrase when the model answered", async () => {
    const failing = (error: Error) =>
      mocks.resolveAgentModel.mockResolvedValue(
        new MockLanguageModelV3({ doGenerate: () => Promise.reject(error) }),
      );
    failing(
      new APICallError({
        message: "Insufficient Balance",
        url: "https://api.deepseek.com",
        requestBodyValues: {},
        statusCode: 402,
        responseBody: '{"error":{"message":"Insufficient Balance"}}',
      }),
    );
    await expect(draft()).rejects.toThrow(/out of credit/);
  });
});
