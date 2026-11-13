import { describe, expect, it } from "vitest";
import { sourceAppItem, SOURCE_APP_KINDS } from "./app-item";
import { sourceKind } from "./kinds";

const base = {
  id: "asrc_1",
  externalId: "ext1",
  title: "Renewal",
  text: "ana@x.com: let's talk",
  url: "https://example.com/1",
  timestamp: "2026-10-20T15:00:00.000Z",
};

describe("sourceAppItem", () => {
  it("files every source kind under a HydraDB class and its toolkit", () => {
    for (const kind of sourceKind.options) {
      const item = sourceAppItem({ ...base, kind });
      expect(item.fields.kind).toBe(SOURCE_APP_KINDS[kind]);
      expect(item.fields.body).toBe(base.text);
      expect(item.externalId).toBe("ext1");
      expect(kind.startsWith(item.provider)).toBe(true);
    }
  });

  it("shapes the fields per class", () => {
    expect(sourceAppItem({ ...base, kind: "gmail_mail" }).fields).toEqual({
      kind: "email",
      subject: "Renewal",
      body: base.text,
      created_at: base.timestamp,
      url: base.url,
    });
    expect(
      sourceAppItem({ ...base, kind: "fireflies_transcripts", url: null }),
    ).toMatchObject({
      provider: "fireflies",
      fields: {
        kind: "meeting",
        title: "Renewal",
        body: base.text,
        started_at: base.timestamp,
      },
    });
    expect(sourceAppItem({ ...base, kind: "hubspot_deals" }).fields).toEqual({
      kind: "custom",
      body: base.text,
      data: { record: "hubspot_deals", title: "Renewal", url: base.url },
    });
  });
});
