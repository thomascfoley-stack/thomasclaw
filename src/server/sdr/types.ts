import { z } from "zod";

// Client-safe: imports zod only. The command center reads these tuples too.

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [k: string]: JsonValue };

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

// The four lanes of today's SDR (docs/sdr-tasks.md). SDR 2 (named
// competitors) waits for the avatar accounts and has no lane yet.
export const SDR_LANES = [
  "email_outbound",
  "linkedin_outbound",
  "reply_watch",
  "daily_report",
] as const;
export type SdrLaneId = (typeof SDR_LANES)[number];
export const sdrLaneSchema = z.enum(SDR_LANES);

export const SDR_RUN_TRIGGERS = ["schedule", "backstop", "manual"] as const;
export type SdrRunTrigger = (typeof SDR_RUN_TRIGGERS)[number];

export const SDR_RUN_MODES = ["live", "dry_run"] as const;
export type SdrRunMode = (typeof SDR_RUN_MODES)[number];
export const sdrRunModeSchema = z.enum(SDR_RUN_MODES);

// A run row is "running" until finalize writes one of the three outcomes.
// The table's CHECK constraint keeps "succeeded" free of an error or a
// blocked reason, so a failed or blocked run can never read as succeeded.
export const SDR_RUN_STATUSES = [
  "running",
  "succeeded",
  "failed",
  "blocked",
] as const;
export type SdrRunStatus = (typeof SDR_RUN_STATUSES)[number];

export const SDR_LEDGER_KINDS = [
  "enrol",
  "stage",
  "opt_out",
  "note",
  "reply",
  "report",
  "campaign",
] as const;
export type SdrLedgerKind = (typeof SDR_LEDGER_KINDS)[number];

// pending: claimed before the outward call. enrolled: Monaco shows the
// sequence. queued: enqueued and confirmed. excluded: Monaco's own rules
// excluded it. unknown: the call's outcome is not known; a later run reads it
// back and never repeats the write. failed: the write definitely did not
// happen. done: a one-step write (stage move, note, opt-out) landed.
export const SDR_LEDGER_STATUSES = [
  "pending",
  "enrolled",
  "queued",
  "excluded",
  "unknown",
  "failed",
  "done",
] as const;
export type SdrLedgerStatus = (typeof SDR_LEDGER_STATUSES)[number];

export const SDR_STAGES = ["contacted", "interested"] as const;
export type SdrStage = (typeof SDR_STAGES)[number];
