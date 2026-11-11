// A handoff's status, with nothing imported: the chat card and the Work
// panel use this in the browser.

export const HANDOFF_STATUSES = [
  "queued",
  "running",
  "done",
  "failed",
  "stopped",
] as const;
export type HandoffStatus = (typeof HANDOFF_STATUSES)[number];

// A receiving agent takes one handoff at a time: these are the ones in its
// way (also the predicate of the partial unique index in the migration).
export const OPEN_HANDOFF_STATUSES = ["queued", "running"] as const;

export function isHandoffStatus(value: string): value is HandoffStatus {
  return HANDOFF_STATUSES.some((status) => status === value);
}

export function isOpenHandoff(status: string): boolean {
  return OPEN_HANDOFF_STATUSES.some((open) => open === status);
}
