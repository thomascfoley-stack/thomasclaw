import { z } from "zod";
import type { SdrMonacoTool } from "./config";
import { jsonValueSchema, type JsonValue, type SdrLaneId } from "./types";

// The SDR's Monaco client: a fixed set of named operations over Monaco's MCP
// tools. A lane gets a client whose policy lists the tools it may call, the
// campaigns it may enrol into and the sequence actions it may apply; any
// other call throws before it leaves the process. There is no generic
// "call any tool" method, so nothing a run reads can reach send_message,
// execute_sql, merges, deletes or campaign and template edits.

export type MonacoCaller = (
  tool: SdrMonacoTool,
  args: Record<string, JsonValue>,
) => Promise<JsonValue>;

export type MonacoPolicy = {
  lane: SdrLaneId;
  tools: readonly SdrMonacoTool[];
  campaignIds: readonly string[];
  sequenceActions: readonly ("enqueue" | "stop")[];
  dryRun: boolean;
};

const WRITE_TOOLS: readonly SdrMonacoTool[] = [
  "enroll_contacts_in_campaign",
  "update_sequence",
  "upsert_contact",
];

export class SdrPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SdrPolicyError";
  }
}

export class MonacoResponseError extends Error {
  constructor(tool: string, detail: string) {
    super(`Monaco ${tool} returned an unexpected response: ${detail}`);
    this.name = "MonacoResponseError";
  }
}

export type MonacoFilterRule = {
  field: string;
  condition: string;
  value?: JsonValue;
};
export type MonacoFilterExpr = {
  operator: "and" | "or";
  filters: (MonacoFilterRule | MonacoFilterExpr)[];
};
export type MonacoFilters = MonacoFilterRule[] | MonacoFilterExpr;

const nullishString = z.string().nullish();

const contactRow = z
  .object({
    id: z.string(),
    account_id: nullishString,
    account_name: nullishString,
    first_name: nullishString,
    last_name: nullishString,
    email: nullishString,
    title: nullishString,
    linkedin_url: nullishString,
    do_not_contact: z.boolean().nullish(),
    notes: nullishString,
    created_at: nullishString,
    last_outbound_at: nullishString,
    last_inbound_at: nullishString,
  })
  .passthrough();
export type MonacoContact = z.infer<typeof contactRow>;

const accountRow = z
  .object({
    id: z.string(),
    name: nullishString,
    status: nullishString,
    owner: z.object({ id: z.string() }).passthrough().nullish(),
    domains: z.array(z.string()).nullish(),
    company: z.object({ domain: nullishString }).passthrough().nullish(),
    last_contacted_at: nullishString,
  })
  .passthrough();
export type MonacoAccount = z.infer<typeof accountRow>;

const opportunityRow = z
  .object({
    id: z.string(),
    account_id: nullishString,
    stage: nullishString,
    actual_close_date: nullishString,
  })
  .passthrough();
export type MonacoOpportunity = z.infer<typeof opportunityRow>;

const sequenceRow = z
  .object({
    id: z.string(),
    contact_id: nullishString,
    status: z.string(),
    template_id: nullishString,
    created_at: z.string(),
    updated_at: nullishString,
    enqueued_at: nullishString,
    started_at: nullishString,
    responded_at: nullishString,
    meeting_booked_at: nullishString,
    exclusion_info: jsonValueSchema.nullish(),
  })
  .passthrough();
export type MonacoSequence = z.infer<typeof sequenceRow>;

const meetingRow = z
  .object({
    id: z.string(),
    account_id: nullishString,
    created_at: nullishString,
    attendees: z
      .array(z.object({ email: nullishString }).passthrough())
      .nullish(),
  })
  .passthrough();
export type MonacoMeeting = z.infer<typeof meetingRow>;

const messageRow = z
  .object({
    conversation_id: nullishString,
    channel: nullishString,
    direction: nullishString,
    preview: nullishString,
    timestamp: z.string(),
    contact_id: nullishString,
  })
  .passthrough();
export type MonacoMessage = z.infer<typeof messageRow>;

const pagination = z
  .object({
    page: z.number().nullish(),
    total_count: z.number().nullish(),
    total_pages: z.number().nullish(),
  })
  .passthrough()
  .nullish();

function pageOf<T, I>(row: z.ZodType<T, z.ZodTypeDef, I>) {
  return z.object({ data: z.array(row), pagination });
}

const contactsPage = pageOf(contactRow);
const accountsPage = pageOf(accountRow);
const opportunitiesPage = pageOf(opportunityRow);
const sequencesPage = pageOf(sequenceRow);
const meetingsPage = pageOf(meetingRow);
const messagesPage = z
  .object({
    data: z.array(messageRow),
    next_cursor: nullishString,
    has_more: z.boolean().nullish(),
  })
  .passthrough();
const meResponse = z
  .object({
    data: z
      .object({ user_id: z.string(), user_email: nullishString })
      .passthrough(),
  })
  .passthrough();
export type MonacoPage<T> = { rows: T[]; totalCount: number | null };

export type ListArgs = {
  filters?: MonacoFilters;
  page?: number;
  pageSize?: number;
  sort?: string;
};

function parseWith<T, I>(
  schema: z.ZodType<T, z.ZodTypeDef, I>,
  tool: string,
  value: JsonValue,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new MonacoResponseError(
      tool,
      first ? `${first.path.join(".")}: ${first.message}` : "no data",
    );
  }
  return parsed.data;
}

// Single-record tools answer either {data: record} or the bare record.
function parseRecord<T, I>(
  schema: z.ZodType<T, z.ZodTypeDef, I>,
  tool: string,
  value: JsonValue,
): T {
  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    value.data !== undefined &&
    value.data !== null &&
    typeof value.data === "object"
  ) {
    return parseWith(schema, tool, value.data);
  }
  return parseWith(schema, tool, value);
}

function listArgs(a: ListArgs): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {
    page: a.page ?? 1,
    page_size: a.pageSize ?? 50,
  };
  if (a.filters) out.filters = a.filters as JsonValue;
  if (a.sort) out.sort = a.sort;
  return out;
}

export function createMonacoClient(caller: MonacoCaller, policy: MonacoPolicy) {
  async function call(
    tool: SdrMonacoTool,
    args: Record<string, JsonValue>,
  ): Promise<JsonValue> {
    if (!policy.tools.includes(tool)) {
      throw new SdrPolicyError(
        `Monaco tool ${tool} is not on the ${policy.lane} lane's list`,
      );
    }
    if (policy.dryRun && WRITE_TOOLS.includes(tool)) {
      throw new SdrPolicyError(`Monaco ${tool} refused: dry run`);
    }
    return caller(tool, args);
  }

  async function list<T, I>(
    tool: SdrMonacoTool,
    schema: z.ZodType<T, z.ZodTypeDef, I>,
    a: ListArgs,
  ): Promise<T> {
    return parseWith(schema, tool, await call(tool, listArgs(a)));
  }

  return {
    policy,

    async getMe(): Promise<{ userId: string; email: string | null }> {
      const me = parseWith(meResponse, "get_me", await call("get_me", {}));
      return { userId: me.data.user_id, email: me.data.user_email ?? null };
    },

    async listContacts(a: ListArgs): Promise<MonacoPage<MonacoContact>> {
      const res = await list("list_contacts", contactsPage, a);
      return { rows: res.data, totalCount: res.pagination?.total_count ?? null };
    },

    async getContact(contactId: string): Promise<MonacoContact> {
      return parseRecord(
        contactRow,
        "get_contact",
        await call("get_contact", { contact_id: contactId }),
      );
    },

    async listAccounts(a: ListArgs): Promise<MonacoPage<MonacoAccount>> {
      const res = await list("list_accounts", accountsPage, a);
      return { rows: res.data, totalCount: res.pagination?.total_count ?? null };
    },

    async listOpportunities(
      a: ListArgs,
    ): Promise<MonacoPage<MonacoOpportunity>> {
      const res = await list("list_opportunities", opportunitiesPage, a);
      return { rows: res.data, totalCount: res.pagination?.total_count ?? null };
    },

    async listSequences(a: ListArgs): Promise<MonacoPage<MonacoSequence>> {
      const res = await list("list_sequences", sequencesPage, a);
      return { rows: res.data, totalCount: res.pagination?.total_count ?? null };
    },

    // Monaco's own count of the matching sequences (one row fetched). Throws
    // when Monaco does not report a total: a cap is never checked against a
    // guess.
    async countSequences(filters: MonacoFilters): Promise<number> {
      const res = await list("list_sequences", sequencesPage, {
        filters,
        pageSize: 1,
      });
      const total = res.pagination?.total_count;
      if (typeof total !== "number") {
        throw new MonacoResponseError("list_sequences", "no total_count");
      }
      return total;
    },

    async listMeetings(a: ListArgs): Promise<MonacoPage<MonacoMeeting>> {
      const res = await list("list_meetings", meetingsPage, a);
      return { rows: res.data, totalCount: res.pagination?.total_count ?? null };
    },

    async getMessages(a: {
      contactId: string;
      channels: ("email" | "linkedin")[];
      pageSize: number;
    }): Promise<MonacoMessage[]> {
      const res = parseWith(
        messagesPage,
        "get_messages",
        await call("get_messages", {
          contact_id: a.contactId,
          channels: a.channels,
          page_size: a.pageSize,
        }),
      );
      return res.data;
    },

    // One new audience per call, named uniquely per run; Monaco rejects a
    // duplicate name, so a retried call cannot enrol the same list twice.
    async enrollContacts(a: {
      campaignId: string;
      audienceName: string;
      contactIds: string[];
    }): Promise<void> {
      if (!policy.campaignIds.includes(a.campaignId)) {
        throw new SdrPolicyError(
          `Campaign ${a.campaignId} is not the ${policy.lane} lane's campaign`,
        );
      }
      if (a.contactIds.length === 0) return;
      await call("enroll_contacts_in_campaign", {
        campaign_id: a.campaignId,
        audience_name: a.audienceName,
        contact_ids: a.contactIds,
      });
    },

    async updateSequence(a: {
      sequenceId: string;
      action: "enqueue" | "stop";
    }): Promise<MonacoSequence> {
      if (!policy.sequenceActions.includes(a.action)) {
        throw new SdrPolicyError(
          `Sequence action ${a.action} is not allowed on the ${policy.lane} lane`,
        );
      }
      return parseRecord(
        sequenceRow,
        "update_sequence",
        await call("update_sequence", {
          sequence_id: a.sequenceId,
          action: a.action,
        }),
      );
    },

    // The only contact write: do_not_contact on an existing contact, by id
    // (never by email, which could create a contact).
    async setDoNotContact(contactId: string): Promise<void> {
      await call("upsert_contact", { id: contactId, do_not_contact: true });
    },
  };
}

export type MonacoClient = ReturnType<typeof createMonacoClient>;

// Monaco answers statuses in display case ("Queued", "Needs Review"); filter
// values use keys ("queued", "needs_review"). Compare on the key form.
export function sequenceStatusKey(status: string): string {
  return status.trim().toLowerCase().replace(/\s+/g, "_");
}

export function accountStatusKey(status: string | null | undefined): string {
  return (status ?? "").trim().toUpperCase().replace(/\s+/g, "_");
}
