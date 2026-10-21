import "server-only";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getComposioForUser } from "~/server/clients/composio";
import {
  createProviderBudget,
  ProviderDeadlineError,
} from "../provider-budget";
import { addresses } from "../brief/addresses";
import {
  gmailId,
  gmailMetadata,
  gmailProfile,
  providerEnvelope,
} from "../brief/provider.schema";
import {
  type CreatedReplyDraft,
  type CreateReplyDraftInput,
  type CreateReplyDraftOutput,
  gmailDraft,
  gmailDraftCreated,
} from "./draft.schema";

// The draft boundary: four fixed slugs, one of them a write. There is no
// send slug in this module or anywhere under src/server/assistant (a test
// scans for them). The write is executed as the user, in their own mailbox,
// and proven afterwards by reading the draft back by its id.
const draftSlugs = z.enum([
  "GMAIL_GET_PROFILE",
  "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
  "GMAIL_CREATE_EMAIL_DRAFT",
  "GMAIL_GET_DRAFT",
]);

const notCandidateLabels = new Set(["SENT", "DRAFT", "SPAM", "TRASH"]);

const sourceMetadata = gmailMetadata.extend({
  threadId: z.string().max(200).optional(),
});

function failed(message: string): never {
  throw new TRPCError({ code: "BAD_GATEWAY", message });
}

export async function createReplyDraft(
  userId: string,
  input: CreateReplyDraftInput,
): Promise<CreateReplyDraftOutput> {
  const bounded = createProviderBudget(60_000, 15_000);
  const context = await getComposioForUser(userId);
  const session = await bounded(() =>
    context.client.create(context.composioUserId, {}),
  );
  const toolkits = await bounded(() =>
    session.toolkits({ toolkits: ["gmail"] }),
  );
  const connection = toolkits.items.find(
    (toolkit) => toolkit.slug === "gmail",
  )?.connection;
  const accountId = connection?.isActive
    ? connection.connectedAccount?.id
    : undefined;
  if (!accountId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Connect Gmail in Toolkits before creating a draft.",
    });
  }

  async function execute<T>(
    slug: z.infer<typeof draftSlugs>,
    args: Record<string, string | number | boolean>,
    schema: z.ZodType<T, z.ZodTypeDef, object>,
  ): Promise<T> {
    const response = await bounded(() =>
      context.client.tools.execute(draftSlugs.parse(slug), {
        userId: context.composioUserId,
        connectedAccountId: accountId!,
        arguments: args,
        dangerouslySkipVersionCheck: true,
      }),
    );
    if (!response.successful) throw new Error("draft_provider_refused");
    return providerEnvelope(schema).parse(response.data);
  }

  // 1. Who the user is in this mailbox, and which message they chose.
  let own: string;
  let source: z.infer<typeof sourceMetadata>;
  try {
    [{ emailAddress: own }, source] = await Promise.all([
      execute("GMAIL_GET_PROFILE", { user_id: "me" }, gmailProfile),
      execute(
        "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
        { user_id: "me", message_id: input.messageId, format: "metadata" },
        sourceMetadata,
      ),
    ]);
  } catch {
    failed("The message could not be read from Gmail. No draft was created.");
  }
  if ((source.id ?? source.messageId) !== input.messageId) {
    failed("Gmail returned a different message. No draft was created.");
  }
  const headerValues = (name: string) =>
    source.payload.headers
      .filter((header) => header.name.trim().toLowerCase() === name)
      .map((header) => header.value);
  const from = addresses(headerValues("from").join(","));
  if (
    from?.length !== 1 ||
    from[0] === own ||
    source.labelIds.some((label) => notCandidateLabels.has(label))
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Only a message someone else sent to this inbox can get a reply draft.",
    });
  }
  const to = from[0]!;

  // 2. The write, exactly once, with no retry on an unknown outcome.
  let created: z.infer<typeof gmailDraftCreated>;
  try {
    created = await execute(
      "GMAIL_CREATE_EMAIL_DRAFT",
      {
        user_id: "me",
        recipient_email: to,
        subject: input.subject,
        body: input.body,
        is_html: false,
        ...(source.threadId ? { thread_id: source.threadId } : {}),
      },
      gmailDraftCreated,
    );
  } catch (error) {
    if (error instanceof ProviderDeadlineError) {
      return {
        outcome: "unknown",
        notice:
          "Gmail did not answer in time. It may still have created the draft: check your Drafts folder before trying again.",
        tainted: true,
      };
    }
    failed("Gmail refused to create the draft. Nothing was saved.");
  }
  if (!created.id) {
    return {
      outcome: "unknown",
      notice:
        "Gmail answered without a draft id. Check your Drafts folder before trying again.",
      tainted: true,
    };
  }

  // 3. Proof: read the draft back by its id.
  const draft: CreatedReplyDraft["draft"] = {
    id: created.id,
    messageId: created.message?.id ?? null,
    threadId: created.message?.threadId ?? null,
    to,
    subject: input.subject,
    url: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(own)}#drafts`,
  };
  let verification: CreatedReplyDraft["verification"];
  try {
    const stored = await execute(
      "GMAIL_GET_DRAFT",
      { user_id: "me", draft_id: created.id, format: "metadata" },
      gmailDraft,
    );
    const message = stored.message;
    const recipients = addresses(
      (message?.payload?.headers ?? [])
        .filter((header) => header.name.trim().toLowerCase() === "to")
        .map((header) => header.value)
        .join(","),
    );
    const subject = (message?.payload?.headers ?? []).find(
      (header) => header.name.trim().toLowerCase() === "subject",
    )?.value;
    draft.messageId = message?.id ?? draft.messageId;
    draft.threadId = message?.threadId ?? draft.threadId;
    const matches =
      stored.id === created.id &&
      (message?.labelIds ?? []).includes("DRAFT") &&
      recipients?.includes(to) === true &&
      subject?.trim() === input.subject;
    verification = matches
      ? { status: "verified", notice: null }
      : {
          status: "mismatch",
          notice:
            "A draft with this id exists in Gmail, but its recipient, subject or labels differ from what was requested. Review it in Gmail before using it.",
        };
  } catch {
    verification = {
      status: "unverified",
      notice:
        "Gmail reported the draft but it could not be read back. Check your Drafts folder.",
    };
  }
  if (draft.messageId && gmailId.safeParse(draft.messageId).success) {
    draft.url = `${draft.url}/${draft.messageId}`;
  }
  return { outcome: "created", draft, verification, tainted: true };
}
