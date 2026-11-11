import "server-only";
import { getComposioForUser } from "~/server/clients/composio";
import { providerEnvelope } from "~/server/clients/composio-provider.schema";
import { sentMessage } from "./email";

// Sends through the user's own Gmail connection (Composio), so the email
// comes from them, to them. Throws with a plain-words reason when Gmail
// isn't connected or refuses; the caller records it on the smoke break.
export async function sendGmail(
  userId: string,
  mail: { to: string; subject: string; html: string },
): Promise<{ id: string | null }> {
  const context = await getComposioForUser(userId);
  const session = await context.client.create(context.composioUserId, {});
  const toolkits = await session.toolkits({ toolkits: ["gmail"] });
  const connection = toolkits.items.find(
    (toolkit) => toolkit.slug === "gmail",
  )?.connection;
  const accountId = connection?.isActive
    ? connection.connectedAccount?.id
    : undefined;
  if (!accountId) {
    throw new Error(
      "Gmail isn't connected. Connect it in Toolkits so the morning email can go out.",
    );
  }
  const response = await context.client.tools.execute("GMAIL_SEND_EMAIL", {
    userId: context.composioUserId,
    connectedAccountId: accountId,
    arguments: {
      recipient_email: mail.to,
      subject: mail.subject,
      body: mail.html,
      is_html: true,
      user_id: "me",
    },
    dangerouslySkipVersionCheck: true,
  });
  if (!response.successful) {
    const reason =
      typeof response.error === "string" && response.error.trim()
        ? response.error.trim()
        : "Gmail refused to send the email.";
    throw new Error(reason.slice(0, 300));
  }
  const parsed = providerEnvelope(sentMessage).safeParse(response.data);
  return { id: parsed.success ? (parsed.data.id ?? null) : null };
}
