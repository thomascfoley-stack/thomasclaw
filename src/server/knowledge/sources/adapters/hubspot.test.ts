import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  SourceReadError,
  type ReadArgument,
  type SourceReader,
} from "../composio-reader";
import {
  companyDomainForContact,
  hubspotCheckpoint,
  hubspotCompaniesAdapter,
  hubspotContactsAdapter,
  hubspotDealsAdapter,
  hubspotNotesAdapter,
  normalizeHubspotCompany,
  normalizeHubspotContact,
  normalizeHubspotDeal,
  normalizeHubspotNote,
  stripHtml,
} from "./hubspot";

type Call = { slug: string; args: Record<string, ReadArgument> };
type Responder = (args: Record<string, ReadArgument>) => object;

function fakeReader(responses: Record<string, object | Responder>) {
  const calls: Call[] = [];
  const reader: SourceReader = {
    accountId: "ca_hs",
    async execute<T>(
      slug: string,
      args: Record<string, ReadArgument>,
      schema: z.ZodType<T, z.ZodTypeDef, object>,
    ): Promise<T> {
      calls.push({ slug, args });
      const response = responses[slug];
      if (!response)
        throw new SourceReadError(`no response for ${slug}`, "rejected");
      const value =
        typeof response === "function"
          ? (response as Responder)(args)
          : response;
      return schema.parse(value);
    },
  };
  return { reader, calls };
}

const now = new Date("2026-10-21T20:00:00Z");
const base = {
  backfillDays: 30,
  exclusions: { labels: [], senders: [], channels: [] },
  now,
  timezone: "UTC",
};

const contact = {
  id: "101",
  properties: {
    email: "Sam.Author@Acme.Example",
    firstname: "Sam",
    lastname: "Author",
    company: "Acme",
    jobtitle: "VP Engineering",
    lifecyclestage: "opportunity",
    hubspot_owner_id: "77",
    lastmodifieddate: "2026-10-20T10:00:00.000Z",
  },
  updatedAt: "2026-10-20T10:00:00.000Z",
};

describe("companyDomainForContact", () => {
  it("prefers the website host, then a non-free-mail email domain", () => {
    expect(
      companyDomainForContact("sam@acme.example", "https://www.Acme.Example/x"),
    ).toBe("acme.example");
    expect(companyDomainForContact("sam@acme.example", null)).toBe(
      "acme.example",
    );
    expect(companyDomainForContact("sam@gmail.com", null)).toBeNull();
  });
});

describe("normalize HubSpot objects", () => {
  it("names a contact email-first with its company domain, stage and owner", () => {
    const item = normalizeHubspotContact(contact, "UTC");
    expect(item.externalId).toBe("101");
    expect(item.title).toBe("Sam Author <sam.author@acme.example>");
    expect(item.text).toContain(
      "HubSpot contact: Sam Author <sam.author@acme.example>",
    );
    expect(item.text).toContain("Company: Acme (acme.example)");
    expect(item.text).toContain("Title: VP Engineering");
    expect(item.url).toBe("https://app.hubspot.com/contacts/_/record/0-1/101");
    expect(item.occurredAt?.toISOString()).toBe("2026-10-20T10:00:00.000Z");
    expect(item.metadata).toEqual({
      object: "contact",
      day: "2026-10-20",
      company: "acme.example",
      stage: "opportunity",
      owner: "77",
      people: "sam.author@acme.example",
    });
  });

  it("names a company by domain", () => {
    const item = normalizeHubspotCompany(
      {
        id: "202",
        properties: {
          name: "Acme",
          domain: "acme.example",
          industry: "SOFTWARE",
          description: "Vector search buyer.",
          hs_lastmodifieddate: "1792490400000",
        },
      },
      "UTC",
    );
    expect(item.title).toBe("Acme (acme.example)");
    expect(item.text).toContain("Industry: SOFTWARE");
    expect(item.text.endsWith("Vector search buyer.")).toBe(true);
    expect(item.occurredAt?.toISOString()).toBe("2026-10-20T10:00:00.000Z");
    expect(item.metadata).toEqual({
      object: "company",
      day: "2026-10-20",
      company: "acme.example",
    });
  });

  it("renders a deal with stage, amount and close date", () => {
    const item = normalizeHubspotDeal(
      {
        id: "303",
        properties: {
          dealname: "Acme pilot",
          dealstage: "qualifiedtobuy",
          pipeline: "default",
          amount: "12000",
          deal_currency_code: "USD",
          closedate: "2026-12-01T00:00:00.000Z",
          hubspot_owner_id: "77",
          hs_lastmodifieddate: "2026-10-20T10:00:00.000Z",
        },
      },
      "UTC",
    );
    expect(item.title).toBe("Acme pilot");
    expect(item.text).toContain("Stage: qualifiedtobuy");
    expect(item.text).toContain("Amount: 12000 USD");
    expect(item.text).toContain("Close date: 2026-12-01");
    expect(item.metadata).toEqual({
      object: "deal",
      day: "2026-10-20",
      stage: "qualifiedtobuy",
      owner: "77",
    });
  });

  it("renders a note with resolved contacts and companies and strips HTML", () => {
    expect(stripHtml("<p>Hi&nbsp;<b>there</b></p><p>Bye</p>")).toBe(
      "Hi there\nBye",
    );
    const item = normalizeHubspotNote(
      {
        engagement: {
          id: "404",
          type: "NOTE",
          timestamp: 1792490400000,
          lastUpdated: 1792494000000,
          ownerId: 77,
        },
        associations: {
          contactIds: [101, 102],
          companyIds: [202],
          dealIds: [303],
        },
        metadata: { body: "<p>Call went well.</p>" },
      },
      {
        contacts: new Map([
          ["101", { name: "Sam Author", email: "sam.author@acme.example" }],
          ["102", null],
        ]),
        companies: new Map([["202", { name: "Acme", domain: "acme.example" }]]),
      },
      "UTC",
    );
    expect(item.externalId).toBe("404");
    expect(item.title).toBe("HubSpot note: Call went well.");
    expect(item.text).toContain(
      "Contacts: Sam Author <sam.author@acme.example>, contact 102",
    );
    expect(item.text).toContain("Companies: Acme (acme.example)");
    expect(item.text).toContain("Deals: 303");
    expect(item.text.endsWith("Call went well.")).toBe(true);
    expect(item.version).toBe("2026-10-20T11:00:00.000Z|NOTE");
    expect(item.metadata).toEqual({
      object: "note",
      day: "2026-10-20",
      company: "acme.example",
      owner: "77",
      people: "sam.author@acme.example",
    });
  });
});

describe("HubSpot search adapters", () => {
  it("filters contacts by lastmodifieddate from the backfill window and pages with `after`", async () => {
    const { reader, calls } = fakeReader({
      HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA: {
        results: [contact, { id: "9", archived: true, properties: {} }],
        paging: { next: { after: "100" } },
      },
    });
    const page = await hubspotContactsAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    const expectedSince = now.getTime() - 30 * 24 * 60 * 60 * 1000;
    expect(calls[0]!.args).toMatchObject({
      filterGroups: [
        {
          filters: [
            {
              propertyName: "lastmodifieddate",
              operator: "GTE",
              value: String(expectedSince),
            },
          ],
        },
      ],
      sorts: [{ propertyName: "lastmodifieddate", direction: "ASCENDING" }],
      limit: 100,
    });
    expect(calls[0]!.args.after).toBeUndefined();
    expect(page.items.map((item) => item.externalId)).toEqual(["101"]);
    expect(page.deletedExternalIds).toEqual(["9"]);
    expect(page.hasMore).toBe(true);
    expect(hubspotCheckpoint.parse(page.checkpoint).pass).toEqual({
      since: expectedSince,
      startedAt: now.getTime(),
      after: "100",
      offset: 0,
    });
  });

  it("resumes from the pass `after` and completes with an overlap", async () => {
    const { reader, calls } = fakeReader({
      HUBSPOT_SEARCH_COMPANIES: { results: [] },
    });
    const startedAt = now.getTime() - 5_000;
    const page = await hubspotCompaniesAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: {
        v: 1,
        since: 500,
        pass: { since: 500, startedAt, after: "200", offset: 0 },
      },
    });
    expect(calls[0]!.args.after).toBe("200");
    expect(calls[0]!.args).toMatchObject({
      filterGroups: [
        { filters: [{ propertyName: "hs_lastmodifieddate", value: "500" }] },
      ],
    });
    expect(page.passCompleted).toBe(true);
    expect(hubspotCheckpoint.parse(page.checkpoint)).toEqual({
      v: 1,
      since: startedAt - 60 * 60 * 1000,
      pass: null,
    });
  });

  it("uses the deal search with hs_lastmodifieddate", async () => {
    const { reader, calls } = fakeReader({
      HUBSPOT_SEARCH_DEALS: {
        results: [{ id: 1, properties: { dealname: "D" } }],
      },
    });
    const page = await hubspotDealsAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    expect(calls[0]!.slug).toBe("HUBSPOT_SEARCH_DEALS");
    expect(page.items[0]!.title).toBe("D");
  });
});

describe("hubspotNotesAdapter.fetchPage", () => {
  it("reads the recently-modified feed, resolves associations once per sync, skips tasks, pages by offset", async () => {
    const { reader, calls } = fakeReader({
      HUBSPOT_LIST_RECENTLY_MODIFIED_ENGAGEMENTS: (args) => ({
        results: [
          {
            engagement: { id: 1, type: "NOTE", timestamp: 1792490400000 },
            associations: { contactIds: [101], companyIds: [202] },
            metadata: { body: "first" },
          },
          {
            engagement: { id: 2, type: "TASK", timestamp: 1792490400000 },
            metadata: { body: "todo" },
          },
          {
            engagement: { id: 3, type: "CALL", timestamp: 1792490400000 },
            associations: { contactIds: [101] },
            metadata: { body: "called" },
          },
        ],
        hasMore: args.offset === 0,
        offset: 3,
      }),
      HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA: { results: [contact] },
      HUBSPOT_SEARCH_COMPANIES: {
        results: [
          { id: 202, properties: { name: "Acme", domain: "acme.example" } },
        ],
      },
    });
    const first = await hubspotNotesAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    const expectedSince = now.getTime() - 30 * 24 * 60 * 60 * 1000;
    expect(calls[0]!.args).toEqual({
      since: expectedSince,
      count: 100,
      offset: 0,
    });
    const lookup = calls.find(
      (c) => c.slug === "HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA",
    )!;
    expect(lookup.args).toMatchObject({
      filterGroups: [
        {
          filters: [
            { propertyName: "hs_object_id", operator: "IN", values: ["101"] },
          ],
        },
      ],
    });
    expect(first.items.map((item) => item.externalId)).toEqual(["1", "3"]);
    expect(first.items[0]!.metadata.people).toBe("sam.author@acme.example");
    expect(first.items[0]!.metadata.company).toBe("acme.example");
    expect(first.items[1]!.title).toBe("HubSpot call: called");
    expect(first.hasMore).toBe(true);
    expect(hubspotCheckpoint.parse(first.checkpoint).pass?.offset).toBe(3);

    const second = await hubspotNotesAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: first.checkpoint,
    });
    expect(
      calls.filter((c) => c.slug === "HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA"),
    ).toHaveLength(1);
    expect(second.hasMore).toBe(false);
    expect(second.passCompleted).toBe(true);
  });

  it("keeps ids when the association lookup is refused", async () => {
    const { reader } = fakeReader({
      HUBSPOT_LIST_RECENTLY_MODIFIED_ENGAGEMENTS: {
        results: [
          {
            engagement: { id: 5, type: "NOTE", timestamp: 1792490400000 },
            associations: { contactIds: [9] },
            metadata: { body: "x" },
          },
        ],
        hasMore: false,
      },
      HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA: () => {
        throw new SourceReadError("scope missing", "rejected");
      },
    });
    const page = await hubspotNotesAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    expect(page.items[0]!.text).toContain("Contacts: contact 9");
    expect(page.notices.join(" ")).toMatch(/could not be looked up/);
  });
});
