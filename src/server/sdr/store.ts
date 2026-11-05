import type {
  SdrLaneId,
  SdrLedgerKind,
  SdrLedgerStatus,
  SdrStage,
} from "./types";

// The content-free ledger (sdr_ledger): ids, codes and dates only, never a
// name, a message or a note's text. Its unique key is what stops a retried
// or overlapping run from enrolling a person twice, moving a card twice or
// posting the day's report twice. Campaign rows name the campaign the owner
// launched or paused from the command center; those are not run writes.

export const ledgerKey = {
  enrol: (campaignId: string, contactId: string) =>
    `enrol:${campaignId}:${contactId}`,
  stage: (issueId: string, stage: SdrStage) => `stage:${issueId}:${stage}`,
  optOut: (contactId: string) => `opt_out:${contactId}`,
  note: (issueId: string, what: string, ptDate: string) =>
    `note:${issueId}:${what}:${ptDate}`,
  reply: (contactId: string, at: string) => `reply:${contactId}:${at}`,
  report: (ptDate: string) => `report:${ptDate}`,
  // Command-center campaign actions (campaigns.ts): a create is keyed by the
  // name Monaco must keep unique, a status change by campaign and target.
  campaign: (action: "create" | "active" | "paused", subject: string) =>
    `campaign:${action}:${subject}`,
};

export type LedgerRow = {
  key: string;
  kind: SdrLedgerKind;
  lane: SdrLaneId;
  runId: string;
  status: SdrLedgerStatus;
  ptDate: string;
  contactId: string | null;
  accountId: string | null;
  campaignId: string | null;
  sequenceId: string | null;
  issueId: string | null;
  stage: SdrStage | null;
  reasonCode: string | null;
  createdAt: Date;
};

export type NewLedgerRow = Pick<
  LedgerRow,
  "key" | "kind" | "lane" | "runId" | "ptDate"
> &
  Partial<
    Pick<
      LedgerRow,
      | "status"
      | "contactId"
      | "accountId"
      | "campaignId"
      | "sequenceId"
      | "issueId"
      | "stage"
      | "reasonCode"
    >
  >;

export type LedgerPatch = Partial<
  Pick<LedgerRow, "status" | "sequenceId" | "reasonCode">
>;

export interface SdrStore {
  // Inserts the row; false when the key already exists. A row that ended
  // "failed" (the write definitely did not happen) is re-claimed instead.
  claim(row: NewLedgerRow): Promise<boolean>;
  update(key: string, patch: LedgerPatch): Promise<void>;
  // Enrolments that count toward a day's cap: every enrol row of the lane on
  // that PT date that did not definitely fail.
  countEnrolments(lane: SdrLaneId, ptDate: string): Promise<number>;
  // Contacts the SDR has ever enrolled (or tried to, outcome not failed) in
  // the campaign, out of the given ids.
  enrolledContactIds(
    campaignId: string,
    contactIds: readonly string[],
  ): Promise<Set<string>>;
  // Linear cards with a live SDR enrolment on the lane (not failed, not
  // excluded by Monaco: an excluded card is parked by its 30-day skip note).
  enrolledIssueIds(lane: SdrLaneId): Promise<Set<string>>;
  optedOutContactIds(contactIds: readonly string[]): Promise<Set<string>>;
  // Enrolments whose outcome is not settled yet (pending, unknown, enrolled)
  // since the given date, oldest first.
  openEnrolments(lane: SdrLaneId, since: Date): Promise<LedgerRow[]>;
  // The SDR's own enrolments in a campaign since a date (for meetings).
  enrolmentsSince(campaignId: string, since: Date): Promise<LedgerRow[]>;
  stageMoves(ptDate: string): Promise<Record<SdrStage, number>>;
  // True when a row with the key exists and did not end "failed".
  exists(key: string): Promise<boolean>;
  // Each lane's day so far (for the daily report): paused, and whether a
  // live run since \`since\` succeeded, failed or was blocked.
  laneDay(since: Date): Promise<LaneDay[]>;
}

export type LaneDay = {
  lane: SdrLaneId;
  paused: boolean;
  succeeded: number;
  failed: number;
  blocked: number;
};
