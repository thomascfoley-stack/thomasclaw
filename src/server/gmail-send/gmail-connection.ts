import "server-only";
import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import type {
  createComposioClient,
  getComposioForUser,
} from "~/server/clients/composio";
import type { createProviderBudget } from "~/server/clients/provider-budget";

type ComposioContext = Awaited<ReturnType<typeof getComposioForUser>>;
type ToolResponse = Awaited<
  ReturnType<ReturnType<typeof createComposioClient>["tools"]["execute"]>
>;
type Bounded = ReturnType<typeof createProviderBudget>;
type ToolArgs = Record<string, string | number | boolean>;

export type GmailConnection<S extends string> = {
  // One provider call as the user, on their own connected Gmail account,
  // inside the connection's wait budget or the one given. Only the caller's
  // slugs pass.
  execute: (slug: S, args: ToolArgs, budget?: Bounded) => Promise<ToolResponse>;
};

// Binds every call to the session user's Composio id and their active Gmail
// connected account, and to a fixed slug list the caller owns.
export async function connectGmail<S extends string>(
  context: ComposioContext,
  bounded: Bounded,
  slugs: z.ZodEnum<[S, ...S[]]>,
): Promise<GmailConnection<S>> {
  let toolkits: Awaited<
    ReturnType<
      Awaited<ReturnType<ComposioContext["client"]["create"]>>["toolkits"]
    >
  >;
  try {
    const session = await bounded(() =>
      context.client.create(context.composioUserId, {}),
    );
    toolkits = await bounded(() => session.toolkits({ toolkits: ["gmail"] }));
  } catch {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: "Gmail could not be reached. Nothing was sent.",
    });
  }
  const connection = toolkits.items.find(
    (toolkit) => toolkit.slug === "gmail",
  )?.connection;
  const accountId = connection?.isActive
    ? connection.connectedAccount?.id
    : undefined;
  if (!accountId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Connect Gmail in Toolkits first.",
    });
  }
  return {
    execute: (slug, args, budget = bounded) =>
      budget(() =>
        context.client.tools.execute(slugs.parse(slug), {
          userId: context.composioUserId,
          connectedAccountId: accountId,
          arguments: args,
          dangerouslySkipVersionCheck: true,
        }),
      ),
  };
}
