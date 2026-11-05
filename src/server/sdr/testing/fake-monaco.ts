import type { SdrMonacoTool } from "../config";
import type { MonacoCaller } from "../monaco";
import type { JsonValue } from "../types";

// A small in-memory Monaco behind the MCP tool names the SDR calls, with the
// response shapes read from Monaco on 2026-11-03 ({data, pagination}) and a
// filter engine for the fields and conditions the lanes use. It records
// every call so tests can assert what was (and was not) written.

export type FakeContact = {
  id: string;
  account_id: string | null;
  account_name: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  title: string | null;
  linkedin_url: string | null;
  do_not_contact: boolean;
  notes: string | null;
  created_at: string;
  last_outbound_at: string | null;
  last_inbound_at: string | null;
};

export type FakeAccount = {
  id: string;
  name: string;
  status: string;
  owner: { id: string } | null;
  domains: string[];
  company: { domain: string | null };
  last_contacted_at: string | null;
};

export type FakeSequence = {
  id: string;
  contact_id: string;
  campaign_id: string;
  template_id: string | null;
  status: string;
  created_at: string;
  started_at: string | null;
  responded_at: string | null;
  meeting_booked_at: string | null;
  exclusion_info: JsonValue;
};

export type FakeCampaign = {
  id: string;
  name: string;
  status: string;
  template_id: string | null;
  created_at: string;
  audience_ids: string[];
  prioritized: boolean;
  autopilot: { sender_id: string; daily_rate_target: number }[] | null;
};

export type FakeTemplate = {
  id: string;
  name: string;
  steps: { index: number; type: string }[];
};

export type FakeMessage = {
  conversation_id: string;
  channel: "email" | "linkedin";
  direction: "inbound" | "outbound";
  preview: string;
  timestamp: string;
  contact_id: string;
};

type Filter =
  | { field: string; condition: string; value?: JsonValue }
  | { operator: "and" | "or"; filters: Filter[] };

type Obj = Record<string, JsonValue>;

function isObj(v: JsonValue | undefined): v is Obj {
  return (
    v !== null && v !== undefined && typeof v === "object" && !Array.isArray(v)
  );
}

function toFilter(v: JsonValue | undefined): Filter | null {
  if (Array.isArray(v)) {
    return {
      operator: "and",
      filters: v.map((x) => toFilter(x)).filter((x): x is Filter => !!x),
    };
  }
  if (!isObj(v)) return null;
  if (Array.isArray(v.filters)) {
    return {
      operator: v.operator === "or" ? "or" : "and",
      filters: v.filters
        .map((x) => toFilter(x))
        .filter((x): x is Filter => !!x),
    };
  }
  return {
    field: str(v.field),
    condition: str(v.condition),
    value: v.value,
  };
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "_");

function str(v: JsonValue | undefined): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

export class FakeMonaco {
  meId = "01a07e48-13a5-7b86-96d7-a34da1ff1ff6";
  now = "2026-11-04T06:10:00-08:00";
  contacts: FakeContact[] = [];
  accounts: FakeAccount[] = [];
  opportunities: { id: string; account_id: string; stage: string }[] = [];
  sequences: FakeSequence[] = [];
  meetings: { id: string; account_id: string | null; created_at: string }[] =
    [];
  messages: FakeMessage[] = [];
  campaignTemplates: Record<string, string | null> = {};
  audiences = new Set<string>();
  campaigns: FakeCampaign[] = [];
  templates: FakeTemplate[] = [];
  users: { id: string; email: string; name: string; role: string }[] = [
    {
      id: "01a07e48-13a5-7b86-96d7-a34da1ff1ff6",
      email: "thomas@hydradb.com",
      name: "Thomas",
      role: "ADMIN",
    },
  ];
  // What create_campaign answers for status ("draft" makes the command
  // center launch it with update_campaign).
  createdCampaignStatus = "draft";
  // Contacts Monaco's own rules exclude on enrolment.
  excluded = new Set<string>();
  // Enrolments become visible to list_sequences only after this many reads.
  enrolLag = 0;
  failTool: Partial<Record<SdrMonacoTool, string>> = {};
  // The enrol call lands, then the response is lost (a timeout after write).
  enrolThrowsAfterWrite = false;
  calls: { tool: SdrMonacoTool; args: Obj }[] = [];
  private seq = 0;
  private lagged: { seq: FakeSequence; readsLeft: number }[] = [];

  contact(p: Partial<FakeContact> & { id: string }): FakeContact {
    const c: FakeContact = {
      account_id: null,
      account_name: null,
      first_name: "First",
      last_name: p.id,
      email: null,
      title: null,
      linkedin_url: null,
      do_not_contact: false,
      notes: null,
      created_at: "2026-11-01T10:00:00-08:00",
      last_outbound_at: null,
      last_inbound_at: null,
      ...p,
    };
    this.contacts.push(c);
    return c;
  }

  account(p: Partial<FakeAccount> & { id: string; name: string }): FakeAccount {
    const a: FakeAccount = {
      status: "Prospecting",
      owner: null,
      domains: [],
      company: { domain: null },
      last_contacted_at: null,
      ...p,
    };
    this.accounts.push(a);
    return a;
  }

  template(p: Partial<FakeTemplate> & { id: string }): FakeTemplate {
    const t: FakeTemplate = {
      name: `Template ${p.id}`,
      steps: [{ index: 1, type: "auto_email" }],
      ...p,
    };
    this.templates.push(t);
    return t;
  }

  campaign(p: Partial<FakeCampaign> & { id: string }): FakeCampaign {
    const c: FakeCampaign = {
      name: `Campaign ${p.id}`,
      status: "active",
      template_id: null,
      created_at: "2026-11-01T10:00:00-08:00",
      audience_ids: [],
      prioritized: false,
      autopilot: null,
      ...p,
    };
    this.campaigns.push(c);
    this.campaignTemplates[c.id] = c.template_id;
    return c;
  }

  writes(): { tool: SdrMonacoTool; args: Obj }[] {
    return this.calls.filter((c) =>
      [
        "enroll_contacts_in_campaign",
        "update_sequence",
        "upsert_contact",
        "create_audience",
        "create_campaign",
        "update_campaign",
      ].includes(c.tool),
    );
  }

  private accountOf(accountId: string | null): FakeAccount | undefined {
    return this.accounts.find((a) => a.id === accountId);
  }

  private field(
    entity: string,
    row: Obj,
    field: string,
  ): JsonValue | undefined {
    if (field.startsWith("account.")) {
      const contactAccount =
        entity === "sequences"
          ? this.accountOf(
              this.contacts.find((c) => c.id === row.contact_id)?.account_id ??
                null,
            )
          : this.accountOf(
              typeof row.account_id === "string" ? row.account_id : null,
            );
      if (!contactAccount) return null;
      const sub = field.slice("account.".length);
      if (sub === "status") return contactAccount.status.toUpperCase();
      if (sub === "owner") return contactAccount.owner?.id ?? "Not Assigned";
      if (sub === "domain") return contactAccount.company.domain;
      if (sub === "name") return contactAccount.name;
      return null;
    }
    if (entity === "sequences" && field === "status") {
      return typeof row.status === "string" ? key(row.status) : null;
    }
    return row[field];
  }

  private matches(entity: string, row: Obj, f: Filter): boolean {
    if ("operator" in f) {
      const results = f.filters.map((x) => this.matches(entity, row, x));
      return f.operator === "or"
        ? results.some(Boolean)
        : results.every(Boolean);
    }
    const v = this.field(entity, row, f.field);
    const empty = v === null || v === undefined || v === "";
    switch (f.condition) {
      case "is_empty":
        return empty;
      case "is_not_empty":
        return !empty;
      case "equals":
      case "is":
        if (typeof f.value === "boolean") return v === f.value;
        return str(v).toLowerCase() === str(f.value).toLowerCase();
      case "contains":
        return str(v).toLowerCase().includes(str(f.value).toLowerCase());
      case "greater_than":
      case "greater_than_or_equals": {
        if (empty) return false;
        const a = Date.parse(str(v));
        const b = Date.parse(str(f.value));
        return f.condition === "greater_than" ? a > b : a >= b;
      }
      default:
        throw new Error(`fake monaco: condition ${f.condition} not supported`);
    }
  }

  private list(entity: string, rows: Obj[], args: Obj): JsonValue {
    const filter = toFilter(args.filters);
    const page = typeof args.page === "number" ? args.page : 1;
    const size = typeof args.page_size === "number" ? args.page_size : 50;
    let out = filter
      ? rows.filter((r) => this.matches(entity, r, filter))
      : rows;
    const sort = typeof args.sort === "string" ? args.sort : "-created_at";
    const desc = sort.startsWith("-");
    const sortKey = sort.replace(/^-/, "");
    out = [...out].sort((a, b) => {
      const x = Date.parse(str(a[sortKey]));
      const y = Date.parse(str(b[sortKey]));
      return desc ? y - x : x - y;
    });
    const data = out.slice((page - 1) * size, page * size);
    return {
      data,
      pagination: {
        page,
        page_size: size,
        total_count: out.length,
        total_pages: Math.max(1, Math.ceil(out.length / size)),
      },
    };
  }

  private visibleSequences(): FakeSequence[] {
    for (const l of this.lagged) l.readsLeft -= 1;
    const ready = this.lagged.filter((l) => l.readsLeft < 0);
    this.lagged = this.lagged.filter((l) => l.readsLeft >= 0);
    this.sequences.push(...ready.map((l) => l.seq));
    return this.sequences;
  }

  caller: MonacoCaller = (tool, args) => this.handle(tool, args);

  private async handle(tool: SdrMonacoTool, args: Obj): Promise<JsonValue> {
    this.calls.push({ tool, args });
    const fail = this.failTool[tool];
    if (fail) throw new Error(fail);
    switch (tool) {
      case "get_me":
        return {
          data: {
            user_id: this.meId,
            user_email: "thomas@hydradb.com",
            org_id: "org",
          },
        };
      case "list_contacts":
        return this.list("contacts", this.contacts, args);
      case "get_contact": {
        const c = this.contacts.find((x) => x.id === args.contact_id);
        if (!c) throw new Error("404");
        return { data: c };
      }
      case "list_accounts":
        return this.list("accounts", this.accounts, args);
      case "list_opportunities":
        return this.list("opportunities", this.opportunities, args);
      case "list_sequences":
        return this.list("sequences", this.visibleSequences(), args);
      case "list_meetings":
        return this.list("meetings", this.meetings, args);
      case "get_messages": {
        const channels = Array.isArray(args.channels) ? args.channels : null;
        const data = this.messages
          .filter((m) => m.contact_id === args.contact_id)
          .filter((m) => !channels || channels.includes(m.channel))
          .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
        return { data, next_cursor: null, has_more: false };
      }
      case "enroll_contacts_in_campaign": {
        const name = str(args.audience_name);
        if (this.audiences.has(name))
          throw new Error("audience name already exists");
        this.audiences.add(name);
        const campaignId = str(args.campaign_id);
        const ids = Array.isArray(args.contact_ids)
          ? args.contact_ids.map(str)
          : [];
        for (const id of ids) {
          this.seq += 1;
          const s: FakeSequence = {
            id: `seq_${this.seq}`,
            contact_id: id,
            campaign_id: campaignId,
            template_id: this.campaignTemplates[campaignId] ?? null,
            status: this.excluded.has(id) ? "Excluded" : "Staged",
            created_at: this.now,
            started_at: null,
            responded_at: null,
            meeting_booked_at: null,
            exclusion_info: this.excluded.has(id)
              ? { reason: "Account in NURTURE" }
              : null,
          };
          if (this.enrolLag > 0)
            this.lagged.push({ seq: s, readsLeft: this.enrolLag });
          else this.sequences.push(s);
        }
        if (this.enrolThrowsAfterWrite) throw new Error("timeout after write");
        return { data: { id: campaignId, status: "active" } };
      }
      case "update_sequence": {
        const s = this.sequences.find((x) => x.id === args.sequence_id);
        if (!s) throw new Error("404");
        if (args.action === "enqueue") s.status = "Queued";
        if (args.action === "stop") s.status = "Stopped";
        return { ...s };
      }
      case "upsert_contact": {
        const c = this.contacts.find((x) => x.id === args.id);
        if (!c) throw new Error("404");
        if (typeof args.do_not_contact === "boolean")
          c.do_not_contact = args.do_not_contact;
        return { data: c };
      }
      case "list_campaigns":
        return this.list(
          "campaigns",
          this.campaigns.filter(
            (c) => c.status !== "draft" && c.status !== "archived",
          ),
          args,
        );
      case "get_campaign": {
        const c = this.campaigns.find((x) => x.id === args.campaign_id);
        if (!c) throw new Error("404");
        return { data: c };
      }
      case "list_sequence_templates":
        return { data: this.templates.map(({ id, name }) => ({ id, name })) };
      case "get_sequence_template": {
        const t = this.templates.find(
          (x) => x.id === args.sequence_template_id,
        );
        if (!t) throw new Error("404");
        return { data: t };
      }
      case "list_users":
        return { data: this.users };
      case "create_audience": {
        const name = str(args.name);
        if (this.audiences.has(name))
          throw new Error("audience name already exists");
        this.audiences.add(name);
        return { data: { id: `aud_${this.audiences.size}`, name } };
      }
      case "create_campaign": {
        const name = str(args.name);
        if (this.campaigns.some((c) => c.name === name)) {
          throw new Error("campaign name already exists");
        }
        const rates =
          isObj(args.autopilot_settings) &&
          Array.isArray(args.autopilot_settings.sender_rates)
            ? args.autopilot_settings.sender_rates.flatMap((r) =>
                isObj(r)
                  ? [
                      {
                        sender_id: str(r.sender_id),
                        daily_rate_target: Number(r.daily_rate_target),
                      },
                    ]
                  : [],
              )
            : null;
        const c = this.campaign({
          id: `camp_${this.campaigns.length + 1}`,
          name,
          status: this.createdCampaignStatus,
          template_id: str(args.template_id) || null,
          audience_ids: Array.isArray(args.audience_ids)
            ? args.audience_ids.map(str)
            : [],
          prioritized: args.prioritized === true,
          autopilot: rates,
          created_at: this.now,
        });
        return { data: c };
      }
      case "update_campaign": {
        const c = this.campaigns.find((x) => x.id === args.campaign_id);
        if (!c) throw new Error("404");
        if (typeof args.status === "string") c.status = args.status;
        return { data: c };
      }
    }
  }
}
