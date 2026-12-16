import "server-only";
import { db } from "~/server/clients/db";

// The Space log: every join, seat, share, delete and agent read, so nothing
// in a space happens quietly. Never throws; a log hiccup must not fail the
// action it describes.

export const SPACE_EVENT_KINDS = [
  "created",
  "invited",
  "joined",
  "removed",
  "left",
  "seated",
  "unseated",
  "sharing_on",
  "sharing_off",
  "shared",
  "deleted",
  "agent_read",
  "smoke_break",
  "settings",
] as const;
export type SpaceEventKind = (typeof SPACE_EVENT_KINDS)[number];

const LABEL_MAX = 200;

export async function logSpaceEvent(
  spaceId: string,
  event: { userId: string | null; kind: SpaceEventKind; label: string },
): Promise<void> {
  try {
    await db.officeSpaceEvent.create({
      data: {
        spaceId,
        userId: event.userId,
        kind: event.kind,
        label: event.label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX),
      },
    });
  } catch (error) {
    console.error(
      `[spaces] couldn't log ${event.kind} for ${spaceId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

// Invites used to be for one address, and the log named it.
export function withoutInvitedEmail(label: string): string {
  return label.replace(/ invited \S+@\S+$/, " invited someone");
}

// People type their own name, so it can be anything of any length.
const FIRST_NAME_MAX = 40;

export function firstName(name: string | null | undefined): string {
  const first = [...((name ?? "").trim().split(/\s+/)[0] ?? "")];
  return first.slice(0, FIRST_NAME_MAX).join("") || "Someone";
}
