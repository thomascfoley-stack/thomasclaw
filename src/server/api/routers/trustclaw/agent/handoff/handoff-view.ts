import type { Prisma } from "~/generated/prisma/client";
import { isHandoffStatus, type HandoffStatus } from "./handoff";

// What the chat card and the Work panel show of a handoff.
export const handoffViewSelect = {
  id: true,
  title: true,
  brief: true,
  status: true,
  resultSummary: true,
  error: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
  updatedAt: true,
  from: { select: { id: true, title: true } },
  to: { select: { id: true, title: true } },
} satisfies Prisma.AgentHandoffSelect;

type HandoffRow = Prisma.AgentHandoffGetPayload<{
  select: typeof handoffViewSelect;
}>;

export type HandoffView = Omit<HandoffRow, "status"> & {
  status: HandoffStatus;
};

export function toHandoffView(row: HandoffRow): HandoffView {
  return {
    ...row,
    // A status this build doesn't know reads as failed, never as running.
    status: isHandoffStatus(row.status) ? row.status : "failed",
  };
}
