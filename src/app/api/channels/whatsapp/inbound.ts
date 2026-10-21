import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  digitsOnly,
  isAllowedWhatsAppSender,
  sendWhatsAppText,
} from "~/server/clients/whatsapp";
import { setWhatsAppActive } from "~/server/clients/redis";
import { canUseAssistantBrief } from "~/server/assistant/access";
import {
  isUnlinkCommand,
  parseLinkCommand,
} from "~/server/assistant/channels/link-code";
import {
  claimWhatsAppLink,
  WHATSAPP_KIND,
} from "~/server/assistant/channels/whatsapp-link";
import type { WhatsAppInboundMessage } from "./route.schema";
import { runWhatsAppSegment } from "./whatsapp-segment";

const DAY_MS = 24 * 60 * 60 * 1000;
// 5 wrong codes in 24 h and a sender's link attempts are ignored for a day.
// Counted in Postgres, so it holds without Redis.
const MAX_FAILED_LINKS_PER_DAY = 5;
const EVENT_RETENTION_MS = 30 * DAY_MS;

export const WHATSAPP_REPLIES = {
  linkPending: (hint: string) =>
    `Got it. To finish, open the Assistant page in ThomasClaw on the web and confirm ${hint}.`,
  linkInvalid:
    "That link code is wrong or expired. Get a new one from the Assistant page on the web.",
  linkConflict:
    "This number is already linked to another ThomasClaw account. Unlink it there first.",
  alreadyLinked: "This number is already linked to your Assistant.",
  notLinked:
    "This number isn't linked yet. On the web, open Assistant → WhatsApp to get a link code.",
  textOnly: "I can only read text messages here for now.",
  notEnabled: "The Assistant isn't enabled for this account.",
  unlinked:
    "Unlinked. This number won't reach your Assistant until you link it again.",
} as const;

// Records the message before the ACK. False when Meta already delivered it
// (a retry) - the unique (source, externalId) is the dedupe.
export async function recordInboundEvent(
  message: WhatsAppInboundMessage,
): Promise<string | null> {
  try {
    const row = await db.inboundEvent.create({
      data: {
        source: WHATSAPP_KIND,
        externalId: message.id,
        senderId: digitsOnly(message.from),
      },
      select: { id: true },
    });
    return row.id;
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return null;
    }
    throw err;
  }
}

async function settleEvent(eventId: string, status: string): Promise<void> {
  await db.inboundEvent
    .update({ where: { id: eventId }, data: { status } })
    .catch(() => undefined);
}

async function countRecent(
  senderId: string,
  status: string,
  now: Date,
): Promise<number> {
  return db.inboundEvent.count({
    where: {
      source: WHATSAPP_KIND,
      senderId,
      status,
      createdAt: { gt: new Date(now.getTime() - DAY_MS) },
    },
  });
}

export async function handleWhatsAppMessage(
  message: WhatsAppInboundMessage,
  eventId: string,
  invocationStartedAt: number,
  now: Date = new Date(),
): Promise<void> {
  const waId = digitsOnly(message.from);
  // The webhook already drops these; checked again so this path can never
  // answer a number outside the owner's list.
  if (!isAllowedWhatsAppSender(waId)) {
    await settleEvent(eventId, "ignored");
    return;
  }
  await db.inboundEvent
    .deleteMany({
      where: {
        source: WHATSAPP_KIND,
        senderId: waId,
        createdAt: { lt: new Date(now.getTime() - EVENT_RETENTION_MS) },
      },
    })
    .catch(() => undefined);

  const text = message.type === "text" ? (message.text?.body ?? "") : "";

  const code = parseLinkCommand(text);
  if (code) {
    if (
      (await countRecent(waId, "link_failed", now)) >= MAX_FAILED_LINKS_PER_DAY
    ) {
      await settleEvent(eventId, "ignored");
      return;
    }
    const result = await claimWhatsAppLink(waId, code, now);
    await settleEvent(
      eventId,
      result.kind === "pending" ? "link_pending" : "link_failed",
    );
    const identity =
      result.kind === "pending"
        ? await db.channelIdentity.findUnique({
            where: {
              kind_externalUserId: {
                kind: WHATSAPP_KIND,
                externalUserId: waId,
              },
            },
            select: { displayHint: true },
          })
        : null;
    await sendWhatsAppText(
      waId,
      result.kind === "pending"
        ? WHATSAPP_REPLIES.linkPending(identity?.displayHint ?? "this number")
        : result.kind === "conflict"
          ? WHATSAPP_REPLIES.linkConflict
          : result.kind === "already_linked"
            ? WHATSAPP_REPLIES.alreadyLinked
            : WHATSAPP_REPLIES.linkInvalid,
    );
    return;
  }

  const identity = await db.channelIdentity.findFirst({
    where: { kind: WHATSAPP_KIND, externalUserId: waId, status: "active" },
    select: {
      id: true,
      instanceId: true,
      instance: {
        select: { user: { select: { email: true, emailVerified: true } } },
      },
    },
  });

  if (!identity) {
    // One pointer a day is enough; the rest stay unanswered.
    const told = await countRecent(waId, "unlinked_sender", now);
    await settleEvent(eventId, "unlinked_sender");
    if (told === 0) await sendWhatsAppText(waId, WHATSAPP_REPLIES.notLinked);
    return;
  }

  if (isUnlinkCommand(text)) {
    await db.channelIdentity.update({
      where: { id: identity.id },
      data: { status: "revoked", revokedAt: now },
    });
    await settleEvent(eventId, "ignored");
    await sendWhatsAppText(waId, WHATSAPP_REPLIES.unlinked);
    return;
  }

  if (!canUseAssistantBrief(identity.instance.user)) {
    await settleEvent(eventId, "ignored");
    await sendWhatsAppText(waId, WHATSAPP_REPLIES.notEnabled);
    return;
  }

  if (!text.trim()) {
    await settleEvent(eventId, "ignored");
    await sendWhatsAppText(waId, WHATSAPP_REPLIES.textOnly);
    return;
  }

  await db.channelIdentity.update({
    where: { id: identity.id },
    data: { lastInboundAt: now },
  });
  await settleEvent(eventId, "routed");
  await setWhatsAppActive(identity.instanceId, message.id);
  await runWhatsAppSegment({
    instanceId: identity.instanceId,
    waId,
    messageId: message.id,
    text,
    segment: 1,
    conversationId: null,
    sentText: false,
    invocationStartedAt,
  });
}
