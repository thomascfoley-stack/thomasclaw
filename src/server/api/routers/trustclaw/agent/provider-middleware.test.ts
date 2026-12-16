import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateObject, generateText, tool, type ModelMessage } from "ai";
import { z } from "zod";

// What is really sent to each provider, checked on the outgoing request.

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/company/access", () => ({
  companyName: () => "Company",
  isCompanyMember: () => false,
}));
vi.mock("~/server/clients/crypto", () => ({
  decryptSecret: (value: string) => value,
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    customModel: {
      findUnique: () => Promise.resolve({ providerApiKey: "users-own-key" }),
    },
  },
}));

import { parseAgentError } from "./error-parser";
import { resolveAgentModel } from "./resolve-model";
import { scheduleSchema } from "./tools/schedule.schema";

const tools = { schedule: tool({ inputSchema: scheduleSchema }) };

// A second message in a chat whose first reply used a tool.
const messages: ModelMessage[] = [
  { role: "user", content: "What is scheduled?" },
  {
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "call_1_0",
        toolName: "schedule",
        input: { action: "list" },
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call_1_0",
        toolName: "schedule",
        output: { type: "json", value: { jobs: [] } },
      },
    ],
  },
  { role: "assistant", content: "Nothing." },
  { role: "user", content: "Thanks" },
];

const bodySchema = z
  .object({
    messages: z.array(z.record(z.unknown())).optional(),
    tools: z.array(z.record(z.unknown())).optional(),
  })
  .passthrough();

function sentBody(call = 0) {
  const body = mocks.fetch.mock.calls[call]?.[1]?.body;
  return bodySchema.parse(JSON.parse(typeof body === "string" ? body : "{}"));
}

const reply = (content: string) =>
  Response.json({
    id: "1",
    model: "m",
    created: 1,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  });

async function send(modelId: string) {
  const model = await resolveAgentModel("inst_1", modelId);
  return generateText({ model, messages, tools });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockImplementation(() => Promise.resolve(reply("Hello")));
});

describe("DeepSeek", () => {
  it("is asked not to think, with room for a long reply", async () => {
    await send("deepseek/deepseek-v4-pro");
    expect(sentBody()).toMatchObject({
      reasoning_effort: "none",
      max_tokens: 64_000,
    });
  });

  it("gets a schema in words, since it takes none", async () => {
    mocks.fetch.mockResolvedValue(reply('{"name":"Standup"}'));
    const { object } = await generateObject({
      model: await resolveAgentModel("inst_1", "deepseek/deepseek-v4-pro"),
      schema: z.object({ name: z.string().describe("What to call it") }),
      system: "You name things.",
      prompt: "A daily meeting",
      maxOutputTokens: 500,
    });
    expect(object).toEqual({ name: "Standup" });
    const body = sentBody();
    expect(body).toMatchObject({
      response_format: { type: "json_object" },
      max_tokens: 500,
    });
    expect(body.messages).toHaveLength(2);
    expect(body.messages?.[0]?.content).toMatch(
      /^You name things\.[\s\S]*JSON schema[\s\S]*What to call it/,
    );
  });
});

describe("Kimi", () => {
  it("gets a thought with every earlier tool call, and only there", async () => {
    await send("moonshot/kimi-k3");
    const body = sentBody();
    expect(body.messages?.map((m) => m.reasoning_content)).toEqual([
      undefined,
      " ",
      undefined,
      undefined,
      undefined,
    ]);
    expect(body.messages?.[1]).toHaveProperty("tool_calls");
    expect(body).not.toHaveProperty("reasoning_effort");
  });
});

describe("tool fields the user never mentioned", () => {
  it("stay optional on OpenAI", async () => {
    // The answer's shape doesn't matter here.
    await send("openai/gpt-5.5").catch(() => undefined);
    expect(mocks.fetch.mock.calls[0]?.[0]).toMatch(/\/responses$/);
    expect(sentBody().tools?.[0]).toMatchObject({
      name: "schedule",
      strict: false,
      parameters: { required: ["action"] },
    });
  });

  it("add nothing to what other providers are sent", async () => {
    for (const id of ["groq/gpt-oss-120b", "deepseek/deepseek-flash"]) {
      mocks.fetch.mockClear();
      await send(id);
      expect(sentBody().tools?.[0]?.function).not.toHaveProperty("strict");
    }
  });
});

describe("an account with no credit", () => {
  it.each([
    [
      "openai/gpt-5.5",
      {
        message: "You exceeded your current quota.",
        type: "insufficient_quota",
        code: "credit_balance_exhausted",
      },
    ],
    [
      "google/gemini-3.6-flash",
      {
        message: "Your prepayment credits are depleted.",
        code: 429,
        status: "RESOURCE_EXHAUSTED",
      },
    ],
  ])("is reported at once, not after four retries: %s", async (id, error) => {
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(Response.json({ error }, { status: 429 })),
    );
    const thrown: unknown = await send(id).catch((e: unknown) => e);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(parseAgentError(thrown)).toContain("out of credit");
  });
});

describe("a model that writes less than the limit asked for", () => {
  const refusal = (message: string) =>
    Response.json({ error: { message } }, { status: 400 });
  const ask = async (modelId: string) =>
    generateText({
      model: await resolveAgentModel("inst_1", modelId),
      prompt: "Review the week",
      maxOutputTokens: 16_000,
    });

  it("is asked again without one, so it uses its own", async () => {
    mocks.fetch.mockResolvedValueOnce(
      refusal("`max_completion_tokens` must be less than or equal to `8192`"),
    );
    const { text } = await ask("groq/llama-4-scout");
    expect(text).toBe("Hello");
    expect(sentBody(0)).toMatchObject({ max_tokens: 16_000 });
    expect(sentBody(1)).not.toHaveProperty("max_tokens");
  });

  it.each([
    ["openai/gpt-4-turbo", "Invalid 'max_output_tokens': 16000"],
    ["google/gemini-flash", "it has a maxOutputTokens value of 16000"],
  ])("is asked again on %s too", async (id, message) => {
    mocks.fetch.mockImplementation(() => Promise.resolve(refusal(message)));
    await expect(ask(id)).rejects.toThrow();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(sentBody(0))).toContain("16000");
    expect(JSON.stringify(sentBody(1))).not.toContain("16000");
  });

  it("is left alone when something else was wrong", async () => {
    mocks.fetch.mockImplementation(() =>
      Promise.resolve(refusal("Unknown model")),
    );
    await expect(ask("groq/llama-4-scout")).rejects.toThrow("Unknown model");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
});
