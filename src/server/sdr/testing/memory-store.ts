import type { LaneDay, LedgerRow, NewLedgerRow, SdrStore } from "../store";
import { SDR_LANES, type SdrStage } from "../types";

// SdrStore in memory, for lane tests. Same claim semantics as store-db.ts:
// a unique key, and a "failed" row may be taken again.
export class MemoryStore implements SdrStore {
  rows = new Map<string, LedgerRow>();
  laneDays: LaneDay[] = SDR_LANES.map((lane) => ({
    lane,
    paused: false,
    succeeded: 0,
    failed: 0,
    blocked: 0,
  }));
  private tick = 0;

  private stamp(): Date {
    this.tick += 1;
    return new Date(Date.UTC(2026, 10, 4, 14, 0, 0, this.tick));
  }

  async claim(row: NewLedgerRow): Promise<boolean> {
    const existing = this.rows.get(row.key);
    if (existing && existing.status !== "failed") return false;
    this.rows.set(row.key, {
      key: row.key,
      kind: row.kind,
      lane: row.lane,
      runId: row.runId,
      status: row.status ?? "pending",
      ptDate: row.ptDate,
      contactId: row.contactId ?? existing?.contactId ?? null,
      accountId: row.accountId ?? existing?.accountId ?? null,
      campaignId: row.campaignId ?? existing?.campaignId ?? null,
      sequenceId: row.sequenceId ?? existing?.sequenceId ?? null,
      issueId: row.issueId ?? existing?.issueId ?? null,
      stage: row.stage ?? existing?.stage ?? null,
      reasonCode: row.reasonCode ?? null,
      createdAt: existing?.createdAt ?? this.stamp(),
    });
    return true;
  }

  async update(key: string, patch: Partial<Pick<LedgerRow, "status" | "sequenceId" | "reasonCode">>): Promise<void> {
    const row = this.rows.get(key);
    if (row) this.rows.set(key, { ...row, ...patch });
  }

  private all(): LedgerRow[] {
    return [...this.rows.values()];
  }

  async countEnrolments(lane: LedgerRow["lane"], ptDate: string): Promise<number> {
    return this.all().filter(
      (r) => r.kind === "enrol" && r.lane === lane && r.ptDate === ptDate && r.status !== "failed",
    ).length;
  }

  async enrolledContactIds(campaignId: string, contactIds: readonly string[]): Promise<Set<string>> {
    return new Set(
      this.all()
        .filter(
          (r) =>
            r.kind === "enrol" &&
            r.campaignId === campaignId &&
            r.status !== "failed" &&
            r.contactId !== null &&
            contactIds.includes(r.contactId),
        )
        .map((r) => r.contactId ?? ""),
    );
  }

  async enrolledIssueIds(lane: LedgerRow["lane"]): Promise<Set<string>> {
    return new Set(
      this.all()
        .filter(
          (r) =>
            r.kind === "enrol" &&
            r.lane === lane &&
            r.issueId &&
            r.status !== "failed" &&
            r.status !== "excluded",
        )
        .map((r) => r.issueId ?? ""),
    );
  }

  async optedOutContactIds(contactIds: readonly string[]): Promise<Set<string>> {
    return new Set(
      this.all()
        .filter((r) => r.kind === "opt_out" && r.contactId && contactIds.includes(r.contactId))
        .map((r) => r.contactId ?? ""),
    );
  }

  async openEnrolments(lane: LedgerRow["lane"], since: Date): Promise<LedgerRow[]> {
    return this.all().filter(
      (r) =>
        r.kind === "enrol" &&
        r.lane === lane &&
        ["pending", "unknown", "enrolled"].includes(r.status) &&
        r.createdAt.getTime() >= since.getTime(),
    );
  }

  async enrolmentsSince(campaignId: string, since: Date): Promise<LedgerRow[]> {
    return this.all().filter(
      (r) =>
        r.kind === "enrol" &&
        r.campaignId === campaignId &&
        ["queued", "enrolled"].includes(r.status) &&
        r.createdAt.getTime() >= since.getTime(),
    );
  }

  async stageMoves(ptDate: string): Promise<Record<SdrStage, number>> {
    const out: Record<SdrStage, number> = { contacted: 0, interested: 0 };
    for (const r of this.all()) {
      if (r.kind === "stage" && r.ptDate === ptDate && r.status === "done" && r.stage) {
        out[r.stage] += 1;
      }
    }
    return out;
  }

  async exists(key: string): Promise<boolean> {
    const row = this.rows.get(key);
    return !!row && row.status !== "failed";
  }

  async laneDay(): Promise<LaneDay[]> {
    return this.laneDays;
  }

  byKind(kind: LedgerRow["kind"]): LedgerRow[] {
    return this.all().filter((r) => r.kind === kind);
  }
}
