import { z } from "zod";
import { env } from "~/env";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
// Expo accepts up to 100 messages per request.
const BATCH_SIZE = 100;

export const EXPO_PUSH_TOKEN_PATTERN =
  /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,}\]$/;

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  // In-app path the notification opens, e.g. "/brief".
  data: { url: string };
}

const pushTicket = z.union([
  z.object({ status: z.literal("ok"), id: z.string() }),
  z.object({
    status: z.literal("error"),
    message: z.string().optional(),
    details: z
      .object({ error: z.string().optional() })
      .passthrough()
      .optional(),
  }),
]);
const pushResponse = z.object({ data: z.array(pushTicket) });

export type PushOutcome = "sent" | "unregistered" | "failed";

// Push payloads are visible to Expo, Apple and Google: callers send a title
// and a short summary, never message bodies, addresses or tokens.
// Best-effort: a failure is logged and reported per token, never thrown.
export async function sendExpoPush(
  messages: ExpoPushMessage[],
): Promise<PushOutcome[]> {
  const outcomes: PushOutcome[] = [];
  for (let i = 0; i < messages.length; i += BATCH_SIZE) {
    const batch = messages.slice(i, i + BATCH_SIZE);
    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(env.EXPO_ACCESS_TOKEN
            ? { Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` }
            : {}),
        },
        body: JSON.stringify(
          batch.map((m) => ({ ...m, sound: "default", channelId: "default" })),
        ),
        signal: AbortSignal.timeout(15_000),
      });
      const parsed = response.ok
        ? pushResponse.safeParse(await response.json())
        : null;
      if (!parsed?.success) {
        console.error(`[expo-push] send failed: ${response.status}`);
        outcomes.push(...batch.map(() => "failed" as const));
        continue;
      }
      batch.forEach((_, index) => {
        const ticket = parsed.data.data[index];
        if (ticket?.status === "ok") outcomes.push("sent");
        else if (ticket?.details?.error === "DeviceNotRegistered") {
          outcomes.push("unregistered");
        } else outcomes.push("failed");
      });
    } catch (err) {
      console.error(
        "[expo-push] send error",
        err instanceof Error ? err.message : err,
      );
      outcomes.push(...batch.map(() => "failed" as const));
    }
  }
  return outcomes;
}
