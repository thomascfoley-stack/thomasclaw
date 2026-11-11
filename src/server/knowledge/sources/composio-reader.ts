import type { z } from "zod";
import type { getComposioForInstance } from "~/server/clients/composio";
import { providerEnvelope } from "~/server/clients/composio-provider.schema";

export type SourceReadErrorCode =
  | "deadline"
  | "rejected"
  | "rate_limited"
  | "unavailable"
  | "invalid";

// Slack answers `{"ok":false,"error":"ratelimited"}`; other providers say
// 429 or "too many requests".
const RATE_LIMITED = /rate.?limit|too many requests|\b429\b/i;

export function isRateLimitMessage(message: string): boolean {
  return RATE_LIMITED.test(message);
}

export class SourceReadError extends Error {
  constructor(
    message: string,
    readonly code: SourceReadErrorCode,
  ) {
    super(message);
    this.name = "SourceReadError";
  }
}

// Provider arguments are plain JSON: HubSpot's search filters and sorts are
// nested objects, everything else is scalars or string lists.
export type ReadArgument =
  | string
  | number
  | boolean
  | null
  | ReadArgument[]
  | { [key: string]: ReadArgument };

export interface SourceReader {
  readonly accountId: string;
  execute<T>(
    slug: string,
    args: Record<string, ReadArgument>,
    schema: z.ZodType<T, z.ZodTypeDef, object>,
  ): Promise<T>;
}

type ComposioContext = Awaited<ReturnType<typeof getComposioForInstance>>;

const PER_CALL_MS = 20_000;

// A reader bound to one connected account and one fixed slug allow-list.
// Every call is time-boxed against the sync's deadline; a slug outside the
// allow-list can't be executed no matter what an adapter asks for.
export function createSourceReader(params: {
  context: ComposioContext;
  accountId: string;
  allowedSlugs: readonly string[];
  deadlineAt: number;
}): SourceReader {
  const allowed = new Set(params.allowedSlugs);
  return {
    accountId: params.accountId,
    async execute(slug, args, schema) {
      if (!allowed.has(slug)) {
        throw new SourceReadError(`Slug ${slug} is not allowed`, "invalid");
      }
      const remaining = Math.min(PER_CALL_MS, params.deadlineAt - Date.now());
      if (remaining <= 0) throw new SourceReadError("Out of time", "deadline");
      let timer: ReturnType<typeof setTimeout> | undefined;
      let response: Awaited<
        ReturnType<typeof params.context.client.tools.execute>
      >;
      try {
        response = await Promise.race([
          params.context.client.tools.execute(slug, {
            userId: params.context.composioUserId,
            connectedAccountId: params.accountId,
            arguments: args,
            dangerouslySkipVersionCheck: true,
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(new SourceReadError("Provider timed out", "deadline")),
              remaining,
            );
          }),
        ]);
      } catch (error) {
        if (error instanceof SourceReadError) throw error;
        const message =
          error instanceof Error ? error.message : "Provider call failed";
        throw new SourceReadError(
          message,
          isRateLimitMessage(message) ? "rate_limited" : "unavailable",
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (!response.successful) {
        const message =
          typeof response.error === "string" && response.error.length > 0
            ? response.error.slice(0, 500)
            : "Provider rejected the request";
        throw new SourceReadError(
          message,
          isRateLimitMessage(message) ? "rate_limited" : "rejected",
        );
      }
      const parsed = providerEnvelope(schema).safeParse(response.data);
      if (!parsed.success) {
        throw new SourceReadError(
          `Unexpected ${slug} response shape`,
          "invalid",
        );
      }
      return parsed.data;
    },
  };
}
