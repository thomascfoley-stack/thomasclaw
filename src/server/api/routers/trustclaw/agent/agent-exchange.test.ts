import { beforeEach, describe, expect, it, vi } from "vitest";

const hydra = vi.hoisted(() => ({
  configured: true,
  ingest: vi.fn(),
}));

vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => hydra.configured,
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraIngestAppKnowledge: hydra.ingest,
}));

import {
  AGENT_EXCHANGE_ENTITY,
  agentExchangeHydraId,
  agentIdFromExchangeId,
  recordAgentExchange,
  renderAgentExchange,
  type AgentExchange,
} from "./agent-exchange";

const at = new Date("2026-11-10T14:02:00Z");
const consult: AgentExchange = {
  kind: "consult",
  agent: { id: "cscout", name: "Scout" },
  from: { id: "catlas", name: "Atlas" },
  question: "Who owns Acme?",
  answer: "Dana owns Acme since March.",
  at,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  hydra.configured = true;
  hydra.ingest.mockResolvedValue({ id: "x", status: "queued" });
});

describe("agent exchange ids", () => {
  it("carry the answering agent, so a hit traces back to it", () => {
    const id = agentExchangeHydraId("cscout");
    expect(agentIdFromExchangeId(id)).toBe("cscout");
    expect(agentExchangeHydraId("cscout", "hh1")).toBe("agx_cscout_hh1");
    expect(agentIdFromExchangeId("agx_cscout_hh1")).toBe("cscout");
  });

  it("read nothing out of other documents", () => {
    expect(agentIdFromExchangeId("turn_m1")).toBeNull();
    expect(agentIdFromExchangeId("agentprofile_cscout")).toBeNull();
    expect(agentIdFromExchangeId(undefined)).toBeNull();
    expect(agentIdFromExchangeId("agx_")).toBeNull();
  });
});

describe("renderAgentExchange", () => {
  it("says which agent answered whom, with the question and the answer", () => {
    const doc = renderAgentExchange(consult);
    expect(doc.title).toBe("Scout answered Atlas (2026-11-10 14:02 UTC)");
    expect(doc.type).toBe("agent_exchange");
    expect(doc.text).toContain("Scout, one of the user's agents, answered");
    expect(doc.text).toContain("Question: Who owns Acme?");
    expect(doc.text).toContain(
      "Answer from Scout: Dana owns Acme since March.",
    );
    expect(doc.additionalMetadata).toMatchObject({
      entity: AGENT_EXCHANGE_ENTITY,
      kind: "consult",
      agent: "cscout",
      from: "catlas",
    });
    expect(agentIdFromExchangeId(doc.id)).toBe("cscout");
  });

  it("writes a handoff's result under a stable id", () => {
    const doc = renderAgentExchange({
      ...consult,
      kind: "handoff",
      key: "hh1",
    });
    expect(doc.id).toBe("agx_cscout_hh1");
    expect(doc.title).toBe(
      "Scout finished work for Atlas (2026-11-10 14:02 UTC)",
    );
    expect(doc.text).toContain("Result from Scout:");
  });

  it("bounds a very long answer", () => {
    const doc = renderAgentExchange({ ...consult, answer: "z".repeat(50_000) });
    expect(doc.text.length).toBeLessThanOrEqual(6000);
  });
});

describe("recordAgentExchange", () => {
  it("stores the exchange in the user's own collection", async () => {
    await recordAgentExchange("inst_1", consult);
    expect(hydra.ingest).toHaveBeenCalledTimes(1);
    const call = hydra.ingest.mock.calls[0]?.[0] as {
      collection: string;
      source: { id: string };
    };
    expect(call.collection).toBe("col_inst_1");
    expect(agentIdFromExchangeId(call.source.id)).toBe("cscout");
  });

  it("writes nothing without HydraDB or without an answer", async () => {
    await recordAgentExchange("inst_1", { ...consult, answer: "  " });
    hydra.configured = false;
    await recordAgentExchange("inst_1", consult);
    expect(hydra.ingest).not.toHaveBeenCalled();
  });

  it("never throws when HydraDB does", async () => {
    hydra.ingest.mockRejectedValue(new Error("503"));
    await expect(
      recordAgentExchange("inst_1", consult),
    ).resolves.toBeUndefined();
  });
});
