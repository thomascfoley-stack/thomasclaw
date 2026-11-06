import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  assistantSourceRecord: { findMany: vi.fn() },
}));
vi.mock("~/server/clients/db", () => ({ db }));

import {
  assistantRecordId,
  lookupAssistantRecordKinds,
  sourceKindForAssistantKind,
  sourceKindForDocumentType,
  sourceKindForId,
  sourceKindForProvider,
} from "./memory-graph-sources";

const RECORD = `asrc_${"a1".repeat(16)}`;

describe("memory graph sources", () => {
  it("reads the kind from the ids we mint, chunk suffix or not", () => {
    expect(sourceKindForId("turn_ckabc123_0")).toBe("chat");
    expect(sourceKindForId("act_settings_model")).toBe("activity");
    expect(sourceKindForId("mem_4f7d-1")).toBe("memory");
    expect(sourceKindForId("ks_9e2c_chunk_3")).toBe("file");
    expect(sourceKindForId("office_abc")).toBe("office");
    expect(sourceKindForId(RECORD)).toBeNull();
    expect(sourceKindForId("policy_main_chunk_3")).toBeNull();
    expect(sourceKindForId(undefined)).toBeNull();
  });

  it("finds connected-app record ids inside chunk ids", () => {
    expect(assistantRecordId(`${RECORD}_2`)).toBe(RECORD);
    expect(assistantRecordId("asrc_short")).toBeNull();
  });

  it("maps document types, pipeline kinds and providers", () => {
    expect(sourceKindForDocumentType("gmail")).toBe("mail");
    expect(sourceKindForDocumentType("conversation_turn")).toBe("chat");
    expect(sourceKindForDocumentType("pdf")).toBeNull();
    expect(sourceKindForAssistantKind("slack_channel_history")).toBe("slack");
    expect(sourceKindForAssistantKind("fireflies_transcripts")).toBe("meeting");
    expect(sourceKindForAssistantKind("hubspot_deals")).toBe("crm");
    expect(sourceKindForAssistantKind("googlecalendar_events")).toBe(
      "calendar",
    );
    expect(sourceKindForProvider("Gmail")).toBe("mail");
    expect(sourceKindForProvider("")).toBeNull();
  });

  it("looks record kinds up in the ledger once per id", async () => {
    db.assistantSourceRecord.findMany.mockResolvedValueOnce([
      { hydraId: RECORD, source: { kind: "gmail_mail" } },
    ]);
    const kinds = await lookupAssistantRecordKinds("inst", [RECORD, RECORD]);
    expect(kinds.get(RECORD)).toBe("mail");
    expect(db.assistantSourceRecord.findMany).toHaveBeenCalledWith({
      where: { instanceId: "inst", hydraId: { in: [RECORD] } },
      select: { hydraId: true, source: { select: { kind: true } } },
    });
  });
});
