import type { ToolSet } from "ai";
import { TRPCError } from "@trpc/server";
import {
  getComposioForInstance,
  hasComposioKey,
} from "~/server/clients/composio";

// Normally well under a second. The SDK's own limit is a minute per try.
const CONNECT_TIMEOUT_MS = 20_000;

export interface ConnectedApps {
  tools: ToolSet;
  // Why the apps can't be used in this run, as a sentence for the user. Null
  // when they can, or when there is no Composio key to begin with.
  problem: string | null;
}

async function composioTools(instanceId: string): Promise<ToolSet> {
  const { client, composioUserId } = await getComposioForInstance(instanceId);
  const session = await client.create(composioUserId, {
    manageConnections: { waitForConnections: true },
  });
  return session.tools();
}

// The run's connected-app tools. Never throws: the agent works without them,
// so Composio being down or turning the key away must not end the chat.
export async function loadConnectedApps(
  instanceId: string,
  // The user's own key as stored (encrypted), or null on the shared one.
  storedKey: string | null,
): Promise<ConnectedApps> {
  if (!hasComposioKey(storedKey)) return { tools: {}, problem: null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const tools = await Promise.race([
      composioTools(instanceId),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Composio took too long to answer")),
          CONNECT_TIMEOUT_MS,
        );
      }),
    ]);
    return { tools, problem: null };
  } catch (error) {
    const status = statusOf(error);
    console.error(
      `[agent] connected apps unavailable for ${instanceId}:`,
      status ?? (error instanceof Error ? error.message : "unknown error"),
    );
    return { tools: {}, problem: describe(error, status, storedKey !== null) };
  } finally {
    clearTimeout(timer);
  }
}

function statusOf(error: unknown): number | null {
  return error instanceof Error &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : null;
}

function describe(
  error: unknown,
  status: number | null,
  ownKey: boolean,
): string {
  const unavailable = "Your connected apps aren't available right now";
  // Our own sentence, such as a stored key that can't be read.
  if (error instanceof TRPCError) return `${unavailable}. ${error.message}`;
  if (status === 401 || status === 403) {
    return ownKey
      ? `${unavailable}: Composio didn't accept your Composio key. Check it in Settings, under Models and keys.`
      : `${unavailable}: Composio didn't accept this site's key. Nothing you need to change.`;
  }
  return `${unavailable}: Composio, which connects them, isn't responding. Try again in a few minutes.`;
}

// Told to the model as well, so it doesn't promise what it can't do or guess
// at a cause.
export function connectedAppsNote(problem: string): string {
  return `## Connected apps right now\n\n${problem} You have none of their tools in this run. If the user asks for something that needs one, say so and give that reason. Their AI key and model are fine, so don't suggest changing them. Never pretend you did it.`;
}
