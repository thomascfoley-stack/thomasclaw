import "server-only";
import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import { recordActivityForUser } from "~/server/api/routers/trustclaw/activity-memory";
import { loadOffice } from "../load-office";
import type { SpaceMembership } from "./access";
import { firstName, logSpaceEvent } from "./log";
import { canSeatBot, HEADLINE_MAX } from "./seatable";

// Seats: a bot from a member's own office, shown in a space. A bot always
// belongs to its owner; seating shows it (name, status, a headline the owner
// writes), and a separate switch, off by default, shares its work.

export { canSeatBot, HEADLINE_MAX };

function cleanHeadline(value: string | null | undefined): string | null {
  const flat = (value ?? "").replace(/\s+/g, " ").trim();
  return flat ? flat.slice(0, HEADLINE_MAX) : null;
}

async function ownerName(userId: string): Promise<string> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { name: true },
  });
  return firstName(user?.name);
}

export async function seatBot(params: {
  membership: SpaceMembership;
  botId: string;
  headline?: string | null;
}): Promise<{ botName: string }> {
  const { space, userId } = params.membership;
  const office = await loadOffice(userId, new Date(), { ensureJob: false });
  const bot = office.bots.find((b) => b.id === params.botId);
  if (!bot) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "That bot isn't in your office.",
    });
  }
  const allowed = canSeatBot(bot);
  if (!allowed.ok) {
    throw new TRPCError({ code: "BAD_REQUEST", message: allowed.reason });
  }
  const headline = cleanHeadline(params.headline);
  const existing = await db.officeSpaceSeat.findUnique({
    where: { spaceId_userId_botId: { spaceId: space.id, userId, botId: bot.id } },
    select: { id: true },
  });
  await db.officeSpaceSeat.upsert({
    where: { spaceId_userId_botId: { spaceId: space.id, userId, botId: bot.id } },
    create: { spaceId: space.id, userId, botId: bot.id, headline },
    update: { headline },
  });
  if (!existing) {
    await logSpaceEvent(space.id, {
      userId,
      kind: "seated",
      label: `${await ownerName(userId)} seated ${bot.name}`,
    });
    recordActivityForUser(userId, {
      kind: "space",
      title: `Seated ${bot.name} in the ${space.name} space`,
      text: "Members see its name, status and headline; its work stays private until sharing is turned on.",
      key: `space_seat_${space.id}_${bot.id}`,
    });
  }
  return { botName: bot.name };
}

export async function unseatBot(params: {
  membership: SpaceMembership;
  botId: string;
}): Promise<void> {
  const { space, userId } = params.membership;
  const deleted = await db.officeSpaceSeat.deleteMany({
    where: { spaceId: space.id, userId, botId: params.botId },
  });
  if (deleted.count === 0) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "That bot isn't seated here.",
    });
  }
  await logSpaceEvent(space.id, {
    userId,
    kind: "unseated",
    label: `${await ownerName(userId)} took a bot out of the space`,
  });
}

export async function setSeatSharing(params: {
  membership: SpaceMembership;
  botId: string;
  shareWork: boolean;
}): Promise<void> {
  const { space, userId } = params.membership;
  const updated = await db.officeSpaceSeat.updateMany({
    where: { spaceId: space.id, userId, botId: params.botId },
    data: { shareWork: params.shareWork },
  });
  if (updated.count === 0) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Seat the bot first, then share its work.",
    });
  }
  await logSpaceEvent(space.id, {
    userId,
    kind: params.shareWork ? "sharing_on" : "sharing_off",
    label: `${await ownerName(userId)} turned ${params.shareWork ? "on" : "off"} work sharing for a bot`,
  });
}

// Every seat this user holds, across spaces: the "shared" plaque in their
// own office and the seat controls in the detail panel.
export async function listSeatsForUser(userId: string) {
  const rows = await db.officeSpaceSeat.findMany({
    where: { userId },
    select: {
      botId: true,
      headline: true,
      shareWork: true,
      space: { select: { id: true, name: true } },
    },
  });
  return rows.map((r) => ({
    botId: r.botId,
    headline: r.headline,
    shareWork: r.shareWork,
    spaceId: r.space.id,
    spaceName: r.space.name,
  }));
}
