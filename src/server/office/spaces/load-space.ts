import "server-only";
import { db } from "~/server/clients/db";
import { loadOffice } from "../load-office";
import type { OfficeBot } from "../office-bot.schema";
import { requireSpaceMember, type SpaceMembership } from "./access";
import { firstName } from "./log";
import { canSeatBot } from "./seatable";

// A space's floor, for one viewer: every member's seated bots, each in its
// owner's corner. What the viewer sees of a bot depends on who they are:
// their own bots show everything (and keep their commands); other members'
// bots show the safe card (name, status, headline) unless the owner turned
// work sharing on. Built live from each member's own office, so nothing is
// stored for the view.

export type SpaceBot = OfficeBot & {
  // The id in the owner's own office (seat rows use it).
  botId: string;
  owner: { userId: string; name: string; mine: boolean };
  via: string;
  headline: string | null;
  shared: boolean;
};

export type SpaceMemberView = {
  userId: string;
  name: string;
  email: string;
  role: "owner" | "member";
  joinedAt: string;
  emailIdeas: boolean;
  seated: number;
  mine: boolean;
};

export function cornerOf(ownerFirstName: string): string {
  return `${ownerFirstName}'s corner`;
}

export async function loadSpaceOffice(
  userId: string,
  spaceId: string,
  now = new Date(),
): Promise<{
  now: string;
  membership: SpaceMembership;
  members: SpaceMemberView[];
  bots: SpaceBot[];
}> {
  const membership = await requireSpaceMember(userId, spaceId);
  const [members, seats] = await Promise.all([
    db.officeSpaceMember.findMany({
      where: { spaceId },
      orderBy: { joinedAt: "asc" },
      select: {
        userId: true,
        role: true,
        joinedAt: true,
        emailIdeas: true,
        user: { select: { name: true, email: true } },
      },
    }),
    db.officeSpaceSeat.findMany({
      where: { spaceId },
      select: { userId: true, botId: true, headline: true, shareWork: true },
    }),
  ]);
  const offices = await Promise.all(
    members.map((m) =>
      loadOffice(m.userId, now, { ensureJob: false }).catch(() => null),
    ),
  );

  const bots: SpaceBot[] = [];
  const memberViews: SpaceMemberView[] = [];
  members.forEach((m, i) => {
    const office = offices[i];
    const first = firstName(m.user.name);
    const mine = m.userId === userId;
    let seated = 0;
    for (const seat of seats.filter((s) => s.userId === m.userId)) {
      const bot = office?.bots.find((b) => b.id === seat.botId);
      if (!bot || !canSeatBot(bot).ok) continue;
      seated += 1;
      const open = mine || seat.shareWork;
      const via =
        bot.source === "feed"
          ? (office?.feed?.name ?? "an outside platform")
          : "HydraSpace";
      bots.push({
        ...bot,
        id: `space:${m.userId}:${bot.id}`,
        botId: bot.id,
        name: `${bot.name} · ${first} · via ${via}`,
        team: cornerOf(first),
        role: bot.role ? `${bot.team} · ${bot.role}` : bot.team,
        currentTask: open ? bot.currentTask : seat.headline,
        waitingOn: open ? bot.waitingOn : [],
        recentActivity: open ? bot.recentActivity : [],
        action: mine ? bot.action : null,
        // Which of the owner's agents a task belongs to stays in their office.
        belongsTo: undefined,
        owner: { userId: m.userId, name: first, mine },
        via,
        headline: seat.headline,
        shared: seat.shareWork,
      });
    }
    memberViews.push({
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      role:
        m.role === "owner" || m.userId === membership.space.ownerUserId
          ? "owner"
          : "member",
      joinedAt: m.joinedAt.toISOString(),
      emailIdeas: m.emailIdeas,
      seated,
      mine,
    });
  });

  return { now: now.toISOString(), membership, members: memberViews, bots };
}
