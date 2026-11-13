import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  assistantSourceRecord: { findMany: vi.fn() },
  knowledgeSource: { findMany: vi.fn() },
}));
vi.mock("~/server/clients/db", () => ({ db }));

import {
  assistantRecordId,
  knowledgeSourceId,
  lookupAssistantRecordKinds,
  lookupKnowledgeSourceKinds,
  sourceKindForAssistantKind,
  sourceKindForDocumentType,
  sourceKindForId,
  sourceKindForKnowledgeSource,
  sourceKindForProvider,
  spaceSourceKindForDocument,
  spaceSourceKindForId,
  unknownChunkShapes,
} from "./memory-graph-sources";

const RECORD = `asrc_${"a1".repeat(16)}`;
const APP_SOURCE = `ksapp_${"b2".repeat(16)}`;

describe("memory graph sources", () => {
  it("files a space's bot reports under Bot Office and the rest as knowledge", () => {
    expect(spaceSourceKindForId(`space_line_${"c3".repeat(16)}_0`)).toBe(
      "office",
    );
    expect(spaceSourceKindForId("space_smoke_break_9f1c")).toBe("office");
    expect(spaceSourceKindForId("space_result_9f1c")).toBe("office");
    expect(spaceSourceKindForId("space_share_9f1c")).toBe("knowledge");
    expect(spaceSourceKindForId(`space_source_${"d4".repeat(16)}`)).toBe(
      "knowledge",
    );
    expect(spaceSourceKindForId(undefined)).toBe("knowledge");
    expect(spaceSourceKindForId("turn_ckabc123_0")).toBe("knowledge");
  });

  it("names a shared record's app from the hit's metadata", () => {
    expect(
      spaceSourceKindForDocument("space_source_record", "slack_channel_history"),
    ).toBe("slack");
    expect(
      spaceSourceKindForDocument("space_source_record", "fireflies_transcripts"),
    ).toBe("meeting");
    expect(spaceSourceKindForDocument("space_source_record", undefined)).toBe(
      "knowledge",
    );
    expect(spaceSourceKindForDocument("space_bot_line", undefined)).toBe(
      "office",
    );
    expect(spaceSourceKindForDocument("space_share", "slack")).toBe(
      "knowledge",
    );
    expect(spaceSourceKindForDocument(undefined, undefined)).toBe("knowledge");
  });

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

  it("summarises unplaced chunk ids by shape, never by content", () => {
    expect(unknownChunkShapes([])).toBeNull();
    const summary = unknownChunkShapes([
      "3f2a9c1b-77aa-4c1e-9b1d-0a1b2c3d4e5f",
      "3f2a9c1b-77aa-4c1e-9b1d-0a1b2c3d4e60",
      "policy_main_chunk_3",
      undefined,
    ]);
    expect(summary).toBe(
      "4 knowledge relations with no known source; chunk ids: <id> (5 parts, 36 chars) x2, policy (4 parts, 19 chars) x1, (no chunk id) x1",
    );
  });

  it("files knowledge sources under their app, links under files", async () => {
    expect(knowledgeSourceId(`${APP_SOURCE}_chunk_4`)).toBe(APP_SOURCE);
    expect(knowledgeSourceId("ksurl_short")).toBeNull();
    expect(sourceKindForId(`ksurl_${"c3".repeat(16)}_0`)).toBe("file");
    expect(sourceKindForKnowledgeSource("app", "gmail")).toBe("mail");
    expect(sourceKindForKnowledgeSource("app", "notion")).toBe("file");
    expect(sourceKindForKnowledgeSource("url", null)).toBe("file");
    db.knowledgeSource.findMany.mockResolvedValueOnce([
      { hydraId: APP_SOURCE, kind: "app", appType: "slack" },
    ]);
    const kinds = await lookupKnowledgeSourceKinds("inst", [APP_SOURCE]);
    expect(kinds.get(APP_SOURCE)).toBe("slack");
  });
});
