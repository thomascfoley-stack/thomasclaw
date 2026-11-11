import moment from "moment-timezone";
import { z } from "zod";
import {
  SourceReadError,
  type ReadArgument,
  type SourceReader,
} from "../composio-reader";
import {
  formatPerson,
  normalizeEmail,
  peopleTag,
  type Person,
} from "~/server/knowledge/people";
import { boundText } from "../ids";
import { backfillSinceMs } from "../sources.schema";
import type { SourceKind } from "../kinds";
import type { SourceAdapter, SourceItem, SourcePage } from "./types";

// HubSpot objects, one document each, paged by last-modified date through
// the CRM search API (contacts, companies, deals) and the recently-modified
// engagements feed (notes and logged calls, meetings, emails). Contacts are
// named email-first and companies by domain, the same anchors mail and
// calendar use, so the graph joins a CRM row to the person's mail.
const PAGE_SIZE = 100;
const ENGAGEMENT_PAGE = 100;
const LOOKUP_BATCH = 50;
// A pass re-reads this much before its own start.
const OVERLAP_MS = 60 * 60 * 1000;

export const hubspotContactSlugs = [
  "HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA",
] as const;
export const hubspotCompanySlugs = ["HUBSPOT_SEARCH_COMPANIES"] as const;
export const hubspotDealSlugs = ["HUBSPOT_SEARCH_DEALS"] as const;
export const hubspotNoteSlugs = [
  "HUBSPOT_LIST_RECENTLY_MODIFIED_ENGAGEMENTS",
  "HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA",
  "HUBSPOT_SEARCH_COMPANIES",
] as const;

const FREE_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "yandex.com",
  "mail.com",
]);

const CONTACT_PROPERTIES = [
  "email",
  "firstname",
  "lastname",
  "company",
  "jobtitle",
  "phone",
  "website",
  "lifecyclestage",
  "hs_lead_status",
  "hubspot_owner_id",
  "city",
  "country",
  "createdate",
  "lastmodifieddate",
  "notes_last_updated",
];
const COMPANY_PROPERTIES = [
  "name",
  "domain",
  "website",
  "industry",
  "description",
  "city",
  "state",
  "country",
  "numberofemployees",
  "annualrevenue",
  "lifecyclestage",
  "hubspot_owner_id",
  "createdate",
  "hs_lastmodifieddate",
];
const DEAL_PROPERTIES = [
  "dealname",
  "dealstage",
  "pipeline",
  "amount",
  "deal_currency_code",
  "closedate",
  "dealtype",
  "description",
  "hubspot_owner_id",
  "createdate",
  "hs_lastmodifieddate",
];

const properties = z.record(
  z.string().max(200),
  z.union([z.string().max(100_000), z.number(), z.boolean()]).nullable(),
);

const crmObject = z.object({
  id: z.union([z.string().max(64), z.number()]).transform(String),
  properties: properties.nullish(),
  createdAt: z.string().max(64).nullish(),
  updatedAt: z.string().max(64).nullish(),
  archived: z.boolean().nullish(),
});
type CrmObject = z.infer<typeof crmObject>;

const searchPage = z.object({
  results: z.array(crmObject.nullable().catch(null)).max(500).nullish(),
  paging: z
    .object({
      next: z.object({ after: z.string().max(200).nullish() }).nullish(),
    })
    .nullish(),
  total: z.number().int().nullish(),
});

const engagementIds = z.array(z.union([z.number(), z.string().max(64)]));

const engagementRow = z.object({
  engagement: z.object({
    id: z.union([z.number(), z.string().max(64)]).transform(String),
    type: z.string().max(40).nullish(),
    timestamp: z.number().nullish(),
    lastUpdated: z.number().nullish(),
    createdAt: z.number().nullish(),
    ownerId: z.union([z.number(), z.string().max(64)]).nullish(),
    bodyPreview: z.string().max(20_000).nullish(),
  }),
  associations: z
    .object({
      contactIds: engagementIds.nullish(),
      companyIds: engagementIds.nullish(),
      dealIds: engagementIds.nullish(),
    })
    .nullish(),
  metadata: z
    .object({
      body: z.string().max(200_000).nullish(),
      text: z.string().max(200_000).nullish(),
      subject: z.string().max(4000).nullish(),
      title: z.string().max(4000).nullish(),
      html: z.string().max(200_000).nullish(),
      status: z.string().max(100).nullish(),
      durationMilliseconds: z.number().nullish(),
    })
    .nullish(),
});
type EngagementRow = z.infer<typeof engagementRow>;

const engagementPage = z.object({
  results: z.array(engagementRow.nullable().catch(null)).max(500).nullish(),
  hasMore: z.boolean().nullish(),
  offset: z.number().int().nullish(),
});

const NOTE_TYPES = new Set([
  "NOTE",
  "CALL",
  "MEETING",
  "EMAIL",
  "INCOMING_EMAIL",
]);

export const hubspotCheckpoint = z.object({
  v: z.literal(1),
  // Epoch millis the next pass starts from (null = backfill window).
  since: z.number().int().nullable(),
  pass: z
    .object({
      since: z.number().int(),
      startedAt: z.number().int(),
      after: z.string().max(200).nullable(),
      offset: z.number().int().nonnegative(),
    })
    .nullable(),
});
export type HubspotCheckpoint = z.infer<typeof hubspotCheckpoint>;

const initialCheckpoint: HubspotCheckpoint = { v: 1, since: null, pass: null };

function nonEmpty(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.length === 0) return null;
  return value;
}

function prop(value: CrmObject, key: string): string | null {
  const raw = value.properties?.[key];
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  return text.length > 0 ? text : null;
}

function parseWhen(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 1e11) return new Date(numeric);
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dayOf(date: Date | null, timezone: string): string | null {
  return date ? moment(date).tz(timezone).format("YYYY-MM-DD") : null;
}

function formatWhen(date: Date | null, timezone: string): string | null {
  return date ? moment(date).tz(timezone).format("YYYY-MM-DD HH:mm z") : null;
}

export function domainFromWebsite(raw: string | null): string | null {
  if (!raw) return null;
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  try {
    const url = new URL(text.includes("://") ? text : `https://${text}`);
    const host = url.hostname.replace(/^www\./, "");
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

export function companyDomainForContact(
  email: string | null,
  website: string | null,
): string | null {
  const fromSite = domainFromWebsite(website);
  if (fromSite) return fromSite;
  if (!email) return null;
  const domain = email.slice(email.lastIndexOf("@") + 1);
  return FREE_MAIL_DOMAINS.has(domain) ? null : domain;
}

function contactPerson(value: CrmObject): Person | null {
  const email = normalizeEmail(prop(value, "email") ?? "");
  if (!email) return null;
  const name = [prop(value, "firstname"), prop(value, "lastname")]
    .filter((part): part is string => part !== null)
    .join(" ")
    .trim();
  return { name: name || null, email };
}

function contactUrl(id: string): string {
  return `https://app.hubspot.com/contacts/_/record/0-1/${encodeURIComponent(id)}`;
}

function labelled(label: string, value: string | null): string | null {
  return value ? `${label}: ${value}` : null;
}

function modifiedAt(value: CrmObject, key: string): Date | null {
  return parseWhen(prop(value, key) ?? value.updatedAt);
}

export function normalizeHubspotContact(
  value: CrmObject,
  timezone: string,
): SourceItem {
  const person = contactPerson(value);
  const email = person?.email ?? null;
  const name =
    person?.name ??
    [prop(value, "firstname"), prop(value, "lastname")]
      .filter((part): part is string => part !== null)
      .join(" ")
      .trim();
  const who = person ? formatPerson(person) : name || `contact ${value.id}`;
  const companyName = prop(value, "company");
  const domain = companyDomainForContact(email, prop(value, "website"));
  const company = companyName
    ? domain
      ? `${companyName} (${domain})`
      : companyName
    : domain;
  const modified = modifiedAt(value, "lastmodifieddate");
  const created = parseWhen(prop(value, "createdate") ?? value.createdAt);
  const lines = [
    `HubSpot contact: ${who}`,
    labelled("Company", company),
    labelled("Title", prop(value, "jobtitle")),
    labelled("Phone", prop(value, "phone")),
    labelled(
      "Location",
      [prop(value, "city"), prop(value, "country")]
        .filter((part): part is string => part !== null)
        .join(", ") || null,
    ),
    labelled("Lifecycle stage", prop(value, "lifecyclestage")),
    labelled("Lead status", prop(value, "hs_lead_status")),
    labelled("Owner", prop(value, "hubspot_owner_id")),
    labelled("Created", formatWhen(created, timezone)),
    labelled("Last modified", formatWhen(modified, timezone)),
  ].filter((line): line is string => line !== null);
  const day = dayOf(modified, timezone);
  return {
    externalId: value.id,
    version: modified?.toISOString() ?? value.updatedAt ?? "",
    title: who.slice(0, 200),
    text: boundText(lines.join("\n")),
    url: contactUrl(value.id),
    occurredAt: modified,
    metadata: {
      object: "contact",
      ...(day ? { day } : {}),
      ...(domain ? { company: domain.slice(0, 200) } : {}),
      ...(prop(value, "lifecyclestage")
        ? { stage: prop(value, "lifecyclestage")!.slice(0, 100) }
        : {}),
      ...(prop(value, "hubspot_owner_id")
        ? { owner: prop(value, "hubspot_owner_id")!.slice(0, 64) }
        : {}),
      ...peopleTag(email ? [email] : []),
    },
  };
}

export function normalizeHubspotCompany(
  value: CrmObject,
  timezone: string,
): SourceItem {
  const name = prop(value, "name") ?? `company ${value.id}`;
  const domain =
    domainFromWebsite(prop(value, "domain")) ??
    domainFromWebsite(prop(value, "website"));
  const modified = modifiedAt(value, "hs_lastmodifieddate");
  const created = parseWhen(prop(value, "createdate") ?? value.createdAt);
  const description = prop(value, "description");
  const lines = [
    `HubSpot company: ${domain ? `${name} (${domain})` : name}`,
    labelled("Industry", prop(value, "industry")),
    labelled(
      "Location",
      [prop(value, "city"), prop(value, "state"), prop(value, "country")]
        .filter((part): part is string => part !== null)
        .join(", ") || null,
    ),
    labelled("Employees", prop(value, "numberofemployees")),
    labelled("Annual revenue", prop(value, "annualrevenue")),
    labelled("Lifecycle stage", prop(value, "lifecyclestage")),
    labelled("Owner", prop(value, "hubspot_owner_id")),
    labelled("Created", formatWhen(created, timezone)),
    labelled("Last modified", formatWhen(modified, timezone)),
  ].filter((line): line is string => line !== null);
  const day = dayOf(modified, timezone);
  return {
    externalId: value.id,
    version: modified?.toISOString() ?? value.updatedAt ?? "",
    title: (domain ? `${name} (${domain})` : name).slice(0, 200),
    text: boundText(
      description ? `${lines.join("\n")}\n\n${description}` : lines.join("\n"),
    ),
    url: `https://app.hubspot.com/contacts/_/record/0-2/${encodeURIComponent(value.id)}`,
    occurredAt: modified,
    metadata: {
      object: "company",
      ...(day ? { day } : {}),
      ...(domain ? { company: domain.slice(0, 200) } : {}),
      ...(prop(value, "lifecyclestage")
        ? { stage: prop(value, "lifecyclestage")!.slice(0, 100) }
        : {}),
      ...(prop(value, "hubspot_owner_id")
        ? { owner: prop(value, "hubspot_owner_id")!.slice(0, 64) }
        : {}),
    },
  };
}

export function normalizeHubspotDeal(
  value: CrmObject,
  timezone: string,
): SourceItem {
  const name = prop(value, "dealname") ?? `deal ${value.id}`;
  const modified = modifiedAt(value, "hs_lastmodifieddate");
  const created = parseWhen(prop(value, "createdate") ?? value.createdAt);
  const close = parseWhen(prop(value, "closedate"));
  const amount = prop(value, "amount");
  const currency = prop(value, "deal_currency_code");
  const description = prop(value, "description");
  const stage = prop(value, "dealstage");
  const lines = [
    `HubSpot deal: ${name}`,
    labelled("Stage", stage),
    labelled("Pipeline", prop(value, "pipeline")),
    labelled(
      "Amount",
      amount ? (currency ? `${amount} ${currency}` : amount) : null,
    ),
    labelled("Type", prop(value, "dealtype")),
    labelled("Close date", close ? dayOf(close, timezone) : null),
    labelled("Owner", prop(value, "hubspot_owner_id")),
    labelled("Created", formatWhen(created, timezone)),
    labelled("Last modified", formatWhen(modified, timezone)),
  ].filter((line): line is string => line !== null);
  const day = dayOf(modified, timezone);
  return {
    externalId: value.id,
    version: modified?.toISOString() ?? value.updatedAt ?? "",
    title: name.slice(0, 200),
    text: boundText(
      description ? `${lines.join("\n")}\n\n${description}` : lines.join("\n"),
    ),
    url: `https://app.hubspot.com/contacts/_/record/0-3/${encodeURIComponent(value.id)}`,
    occurredAt: modified,
    metadata: {
      object: "deal",
      ...(day ? { day } : {}),
      ...(stage ? { stage: stage.slice(0, 100) } : {}),
      ...(prop(value, "hubspot_owner_id")
        ? { owner: prop(value, "hubspot_owner_id")!.slice(0, 64) }
        : {}),
    },
  };
}

function searchArgs(params: {
  modifiedProperty: string;
  since: number;
  properties: readonly string[];
  after: string | null;
}): Record<string, ReadArgument> {
  return {
    filterGroups: [
      {
        filters: [
          {
            propertyName: params.modifiedProperty,
            operator: "GTE",
            value: String(params.since),
          },
        ],
      },
    ],
    sorts: [{ propertyName: params.modifiedProperty, direction: "ASCENDING" }],
    properties: [...params.properties],
    limit: PAGE_SIZE,
    ...(params.after ? { after: params.after } : {}),
  };
}

function objectAdapter(params: {
  kind: SourceKind;
  slug: string;
  readSlugs: readonly string[];
  modifiedProperty: string;
  properties: readonly string[];
  normalize: (value: CrmObject, timezone: string) => SourceItem;
  noun: string;
}): SourceAdapter {
  return {
    kind: params.kind,
    toolkitSlug: "hubspot",
    readSlugs: params.readSlugs,
    async fetchPage(input): Promise<SourcePage> {
      const parsed = hubspotCheckpoint.safeParse(input.checkpoint);
      let checkpoint: HubspotCheckpoint = parsed.success
        ? parsed.data
        : initialCheckpoint;
      const notices: string[] = [];
      if (!checkpoint.pass) {
        const since =
          checkpoint.since ??
          backfillSinceMs(input.now.getTime(), input.backfillDays);
        checkpoint = {
          ...checkpoint,
          pass: {
            since,
            startedAt: input.now.getTime(),
            after: null,
            offset: 0,
          },
        };
      }
      const pass = checkpoint.pass!;
      const page = await input.reader.execute(
        params.slug,
        searchArgs({
          modifiedProperty: params.modifiedProperty,
          since: pass.since,
          properties: params.properties,
          after: pass.after,
        }),
        searchPage,
      );
      const items: SourceItem[] = [];
      const deletedExternalIds: string[] = [];
      let skipped = 0;
      for (const raw of page.results ?? []) {
        if (!raw) {
          skipped += 1;
          continue;
        }
        if (raw.archived) {
          deletedExternalIds.push(raw.id);
          continue;
        }
        items.push(params.normalize(raw, input.timezone));
      }
      if (skipped > 0)
        notices.push(
          `${skipped} ${params.noun}(s) had an unsupported shape and were skipped.`,
        );
      const after = nonEmpty(page.paging?.next?.after);
      if (after) {
        return {
          items,
          deletedExternalIds,
          checkpoint: { ...checkpoint, pass: { ...pass, after } },
          hasMore: true,
          passCompleted: false,
          notices,
        };
      }
      return {
        items,
        deletedExternalIds,
        checkpoint: { v: 1, since: pass.startedAt - OVERLAP_MS, pass: null },
        hasMore: false,
        passCompleted: true,
        notices,
      };
    },
  };
}

export const hubspotContactsAdapter = objectAdapter({
  kind: "hubspot_contacts",
  slug: "HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA",
  readSlugs: hubspotContactSlugs,
  modifiedProperty: "lastmodifieddate",
  properties: CONTACT_PROPERTIES,
  normalize: normalizeHubspotContact,
  noun: "contact",
});

export const hubspotCompaniesAdapter = objectAdapter({
  kind: "hubspot_companies",
  slug: "HUBSPOT_SEARCH_COMPANIES",
  readSlugs: hubspotCompanySlugs,
  modifiedProperty: "hs_lastmodifieddate",
  properties: COMPANY_PROPERTIES,
  normalize: normalizeHubspotCompany,
  noun: "company",
});

export const hubspotDealsAdapter = objectAdapter({
  kind: "hubspot_deals",
  slug: "HUBSPOT_SEARCH_DEALS",
  readSlugs: hubspotDealSlugs,
  modifiedProperty: "hs_lastmodifieddate",
  properties: DEAL_PROPERTIES,
  normalize: normalizeHubspotDeal,
  noun: "deal",
});

// --- notes and logged activity -------------------------------------------

export interface NoteAssociations {
  contacts: ReadonlyMap<string, Person | null>;
  companies: ReadonlyMap<
    string,
    { name: string | null; domain: string | null }
  >;
}

// Associated contacts and companies resolved during one sync, shared by
// every page of it; keyed by the reader so nothing outlives the sync.
const contactCaches = new WeakMap<SourceReader, Map<string, Person | null>>();
const companyCaches = new WeakMap<
  SourceReader,
  Map<string, { name: string | null; domain: string | null }>
>();

function cacheFor<T>(
  store: WeakMap<SourceReader, Map<string, T>>,
  reader: SourceReader,
): Map<string, T> {
  let cache = store.get(reader);
  if (!cache) {
    cache = new Map();
    store.set(reader, cache);
  }
  return cache;
}

async function lookupByIds(
  reader: SourceReader,
  slug: string,
  ids: readonly string[],
  props: readonly string[],
): Promise<CrmObject[]> {
  const out: CrmObject[] = [];
  for (let offset = 0; offset < ids.length; offset += LOOKUP_BATCH) {
    const batch = ids.slice(offset, offset + LOOKUP_BATCH);
    const page = await reader.execute(
      slug,
      {
        filterGroups: [
          {
            filters: [
              { propertyName: "hs_object_id", operator: "IN", values: batch },
            ],
          },
        ],
        properties: [...props],
        limit: PAGE_SIZE,
      },
      searchPage,
    );
    for (const row of page.results ?? []) if (row) out.push(row);
  }
  return out;
}

async function resolveAssociations(
  reader: SourceReader,
  rows: readonly EngagementRow[],
  notices: string[],
): Promise<NoteAssociations> {
  const contacts = cacheFor(contactCaches, reader);
  const companies = cacheFor(companyCaches, reader);
  const wantContacts = new Set<string>();
  const wantCompanies = new Set<string>();
  for (const row of rows) {
    for (const id of row.associations?.contactIds ?? [])
      if (!contacts.has(String(id))) wantContacts.add(String(id));
    for (const id of row.associations?.companyIds ?? [])
      if (!companies.has(String(id))) wantCompanies.add(String(id));
  }
  try {
    if (wantContacts.size > 0) {
      const found = await lookupByIds(
        reader,
        "HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA",
        [...wantContacts],
        ["email", "firstname", "lastname"],
      );
      for (const row of found) contacts.set(row.id, contactPerson(row));
      for (const id of wantContacts)
        if (!contacts.has(id)) contacts.set(id, null);
    }
    if (wantCompanies.size > 0) {
      const found = await lookupByIds(
        reader,
        "HUBSPOT_SEARCH_COMPANIES",
        [...wantCompanies],
        ["name", "domain", "website"],
      );
      for (const row of found)
        companies.set(row.id, {
          name: prop(row, "name"),
          domain:
            domainFromWebsite(prop(row, "domain")) ??
            domainFromWebsite(prop(row, "website")),
        });
      for (const id of wantCompanies)
        if (!companies.has(id)) companies.set(id, { name: null, domain: null });
    }
  } catch (error) {
    if (!(error instanceof SourceReadError) || error.code !== "rejected")
      throw error;
    notices.push(
      "Associated contacts and companies could not be looked up; notes name them by id this sync.",
    );
  }
  return { contacts, companies };
}

export function stripHtml(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeHubspotNote(
  row: EngagementRow,
  associations: NoteAssociations,
  timezone: string,
): SourceItem {
  const type = (row.engagement.type ?? "NOTE").toUpperCase();
  const when = row.engagement.timestamp
    ? new Date(row.engagement.timestamp)
    : null;
  const modified = row.engagement.lastUpdated
    ? new Date(row.engagement.lastUpdated)
    : when;
  const people: Person[] = [];
  const contactLabels: string[] = [];
  for (const raw of row.associations?.contactIds ?? []) {
    const id = String(raw);
    const person = associations.contacts.get(id) ?? null;
    if (person) {
      people.push(person);
      contactLabels.push(formatPerson(person));
    } else contactLabels.push(`contact ${id}`);
  }
  const companyLabels: string[] = [];
  let firstDomain: string | null = null;
  for (const raw of row.associations?.companyIds ?? []) {
    const id = String(raw);
    const company = associations.companies.get(id);
    if (company?.name || company?.domain) {
      companyLabels.push(
        company.name && company.domain
          ? `${company.name} (${company.domain})`
          : (company.name ?? company.domain!),
      );
      firstDomain ??= company.domain;
    } else companyLabels.push(`company ${id}`);
  }
  const subject = (row.metadata?.subject ?? row.metadata?.title ?? "").trim();
  const body = stripHtml(
    (
      row.metadata?.body ??
      row.metadata?.text ??
      row.metadata?.html ??
      row.engagement.bodyPreview ??
      ""
    ).trim(),
  );
  const typeLabel = type.toLowerCase().replace("_", " ");
  const lines = [
    `HubSpot ${typeLabel}${subject ? `: ${subject}` : ""}`,
    labelled("Date", formatWhen(when, timezone)),
    labelled(
      "Owner",
      row.engagement.ownerId ? String(row.engagement.ownerId) : null,
    ),
    labelled(
      "Contacts",
      contactLabels.length > 0 ? contactLabels.join(", ") : null,
    ),
    labelled(
      "Companies",
      companyLabels.length > 0 ? companyLabels.join(", ") : null,
    ),
    labelled(
      "Deals",
      (row.associations?.dealIds ?? []).length > 0
        ? (row.associations?.dealIds ?? []).map(String).join(", ")
        : null,
    ),
    labelled("Outcome", row.metadata?.status ?? null),
  ].filter((line): line is string => line !== null);
  const firstBodyLine = body.split("\n")[0]?.trim() ?? "";
  const titleBase = subject
    ? subject
    : firstBodyLine
      ? firstBodyLine
      : contactLabels[0]
        ? `${typeLabel} with ${contactLabels[0]}`
        : typeLabel;
  const day = dayOf(when, timezone);
  return {
    externalId: row.engagement.id,
    version: `${modified?.toISOString() ?? ""}|${type}`,
    title: `HubSpot ${typeLabel}: ${titleBase}`.slice(0, 200),
    text: boundText(body ? `${lines.join("\n")}\n\n${body}` : lines.join("\n")),
    url: null,
    occurredAt: when,
    metadata: {
      object: typeLabel.slice(0, 40),
      ...(day ? { day } : {}),
      ...(firstDomain ? { company: firstDomain.slice(0, 200) } : {}),
      ...(row.engagement.ownerId
        ? { owner: String(row.engagement.ownerId).slice(0, 64) }
        : {}),
      ...peopleTag(people.map((p) => p.email)),
    },
  };
}

export const hubspotNotesAdapter: SourceAdapter = {
  kind: "hubspot_notes",
  toolkitSlug: "hubspot",
  readSlugs: hubspotNoteSlugs,
  async fetchPage(input): Promise<SourcePage> {
    const parsed = hubspotCheckpoint.safeParse(input.checkpoint);
    let checkpoint: HubspotCheckpoint = parsed.success
      ? parsed.data
      : initialCheckpoint;
    const notices: string[] = [];
    if (!checkpoint.pass) {
      const since =
        checkpoint.since ??
        backfillSinceMs(input.now.getTime(), input.backfillDays);
      checkpoint = {
        ...checkpoint,
        pass: { since, startedAt: input.now.getTime(), after: null, offset: 0 },
      };
    }
    const pass = checkpoint.pass!;
    const page = await input.reader.execute(
      "HUBSPOT_LIST_RECENTLY_MODIFIED_ENGAGEMENTS",
      { since: pass.since, count: ENGAGEMENT_PAGE, offset: pass.offset },
      engagementPage,
    );
    const rows: EngagementRow[] = [];
    let skipped = 0;
    let otherTypes = 0;
    for (const raw of page.results ?? []) {
      if (!raw) {
        skipped += 1;
        continue;
      }
      if (!NOTE_TYPES.has((raw.engagement.type ?? "NOTE").toUpperCase())) {
        otherTypes += 1;
        continue;
      }
      rows.push(raw);
    }
    if (skipped > 0)
      notices.push(
        `${skipped} engagement(s) had an unsupported shape and were skipped.`,
      );
    const associations = await resolveAssociations(input.reader, rows, notices);
    const items = rows.map((row) =>
      normalizeHubspotNote(row, associations, input.timezone),
    );
    const returned = (page.results ?? []).length;
    const hasMore = Boolean(page.hasMore) && returned > 0;
    if (hasMore) {
      return {
        items,
        deletedExternalIds: [],
        checkpoint: {
          ...checkpoint,
          pass: { ...pass, offset: page.offset ?? pass.offset + returned },
        },
        hasMore: true,
        passCompleted: false,
        notices,
      };
    }
    if (otherTypes > 0 && items.length === 0 && returned > 0)
      notices.push(
        `${otherTypes} engagement(s) were tasks or other types and were not indexed.`,
      );
    return {
      items,
      deletedExternalIds: [],
      checkpoint: { v: 1, since: pass.startedAt - OVERLAP_MS, pass: null },
      hasMore: false,
      passCompleted: true,
      notices,
    };
  },
};
