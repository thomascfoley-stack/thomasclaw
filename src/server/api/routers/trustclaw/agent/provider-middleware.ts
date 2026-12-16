import {
  APICallError,
  defaultSettingsMiddleware,
  type LanguageModelMiddleware,
} from "ai";
import { z } from "zod";
import { OUT_OF_CREDIT } from "./error-parser";

// Where providers differ from what the AI SDK sends by default. Applied in
// directModel (resolve-model.ts).

// Left unsaid, OpenAI's Responses API turns strict mode on, which makes every
// optional tool field required: the model then fills in "" for what the user
// never mentioned.
export const optionalToolFields: LanguageModelMiddleware = {
  specificationVersion: "v3",
  transformParams: ({ params }) =>
    Promise.resolve({
      ...params,
      tools: params.tools?.map((tool) =>
        tool.type === "function"
          ? { ...tool, strict: tool.strict ?? false }
          : tool,
      ),
    }),
};

// DeepSeek thinks by default, and then refuses any request with tools whose
// earlier replies come back without their reasoning_content. The SDK neither
// reads nor sends that field, so thinking is off ("none" is DeepSeek's switch
// for it). Without thinking its replies stop at 8K tokens unless told
// otherwise; 64K is what it allows itself when thinking.
export const deepseekDefaults = defaultSettingsMiddleware({
  settings: {
    maxOutputTokens: 64_000,
    providerOptions: { openai: { reasoningEffort: "none" } },
  },
});

// DeepSeek writes JSON but takes no schema for it, so the schema goes into the
// prompt. The answer is still checked against it on our side.
export const schemaInPrompt: LanguageModelMiddleware = {
  specificationVersion: "v3",
  transformParams: ({ params }) => {
    const { responseFormat, prompt } = params;
    if (responseFormat?.type !== "json" || !responseFormat.schema) {
      return Promise.resolve(params);
    }
    const ask = `Answer only with JSON that fits this JSON schema:\n${JSON.stringify(responseFormat.schema)}`;
    const [first, ...rest] = prompt;
    return Promise.resolve({
      ...params,
      responseFormat: { type: "json" as const },
      prompt:
        first?.role === "system"
          ? [{ ...first, content: `${first.content}\n\n${ask}` }, ...rest]
          : [{ role: "system" as const, content: ask }, ...prompt],
    });
  },
};

// OpenAI, Gemini and Kimi answer 429 for an empty account too, which the SDK
// takes for a rate limit and keeps retrying for half a minute.
async function failFast<T>(call: () => PromiseLike<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (
      APICallError.isInstance(error) &&
      OUT_OF_CREDIT.test(error.responseBody ?? "")
    ) {
      Object.assign(error, { isRetryable: false });
    }
    throw error;
  }
}

export const noRetryWithoutCredit: LanguageModelMiddleware = {
  specificationVersion: "v3",
  wrapGenerate: ({ doGenerate }) => failFast(doGenerate),
  wrapStream: ({ doStream }) => failFast(doStream),
};

const REFUSED_LIMIT = /max_?(?:completion|output|new)?_?tokens/i;

// Background calls leave room for thinking (16K), more than some models write;
// those refuse the call. They are asked again without a limit, so their own
// applies.
export const ownLimitWhenRefused: LanguageModelMiddleware = {
  specificationVersion: "v3",
  wrapGenerate: async ({ doGenerate, params, model }) => {
    try {
      return await doGenerate();
    } catch (error) {
      if (
        params.maxOutputTokens !== undefined &&
        APICallError.isInstance(error) &&
        error.statusCode === 400 &&
        REFUSED_LIMIT.test(error.responseBody ?? "")
      ) {
        return model.doGenerate({ ...params, maxOutputTokens: undefined });
      }
      throw error;
    }
  },
};

const chatBodySchema = z
  .object({ messages: z.array(z.record(z.unknown())) })
  .passthrough();

// Kimi always thinks, and its models have refused an earlier tool call that
// comes back without its reasoning_content, which the SDK drops. A single
// space is the least they take.
export const kimiFetch: typeof fetch = (input, init) => {
  const body = chatBodySchema.safeParse(
    typeof init?.body === "string" ? JSON.parse(init.body) : null,
  );
  if (!body.success) return fetch(input, init);
  const messages = body.data.messages.map((message) =>
    message.tool_calls ? { reasoning_content: " ", ...message } : message,
  );
  return fetch(input, {
    ...init,
    body: JSON.stringify({ ...body.data, messages }),
  });
};
