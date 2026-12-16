import type { SdrLaneId } from "./types";

// The HydraDB SDR (docs/sdr.md). Everything a run may do is listed here by
// name: the Monaco tools and Linear operations per lane, the caps, the
// schedules. Nothing a run reads (a prospect's reply, a Linear card) can add
// to these lists or change a number in them.

export const SDR_TIME_ZONE = "America/Los_Angeles";

// Defaults for SdrSettings (docs/sdr-tasks.md "Fixed ids"). The command
// center can change them; the schema defaults mirror these values.
export const SDR_DEFAULTS = {
  monacoMcpUrl: "https://mcp.monaco.com",
  // Thomas's Monaco user: preflight's get_me must return it, so a key made by
  // anyone else never enrols under their name.
  monacoUserId: "01a07e48-13a5-7b86-96d7-a34da1ff1ff6",
  emailCampaignId: "01a19d93-cc30-7349-9afe-7f278f1a7f8c",
  emailTemplateId: "01a19d93-9430-791e-b90d-24c8dd8b24c8",
  linkedinCampaignId: "01a18ec7-c6bc-75f5-be0e-2b4632feb162",
  linearProjectId: "89d4f3eb-407d-4a48-a9a9-1f08727adad1",
  linearAssigneeEmail: "thomas@hydradb.com",
} as const;

// Linear team GOT labels (read 2026-11-03). Stage labels are one
// single-select group ("Outreach stage"); a stage move removes the others.
export const SDR_LINEAR_LABELS = {
  direct: "5c20647e-a7e0-4cfc-bb4a-300ba5f75952",
  warmIntros: "5e920f52-ce28-4523-9a0f-f71628b990b4",
  toContact: "d6014d2f-a2e1-48e0-adc2-0745ed0ee003",
  contacted: "1b5b44ac-6a5c-4bec-a249-d6800ed04d9d",
  interested: "63244d36-4fda-4652-b879-8128b787af23",
  opportunity: "7beaf3b8-224f-489e-81d4-9d96b97a2749",
  lost: "1fd7792b-dde0-43b4-84fb-81b49e6a203a",
} as const;

export const SDR_STAGE_LABEL_IDS: readonly string[] = [
  SDR_LINEAR_LABELS.toContact,
  SDR_LINEAR_LABELS.contacted,
  SDR_LINEAR_LABELS.interested,
  SDR_LINEAR_LABELS.opportunity,
  SDR_LINEAR_LABELS.lost,
];

// The companies the project guide lists for Nishkarsh (Linear project
// P-GOT-93 description, read 2026-11-03). The guide is not an input to the
// code: this list is the seed of SdrSettings.reservedCompanies, which the
// command center edits.
export const SDR_RESERVED_COMPANIES_SEED = [
  "ServiceNow",
  "Ramp",
  "N8N",
  "Discovery Loop",
  "Anthropic",
  "Exa",
  "Atlassian",
  "Sierra",
  "HubSpot",
  "Cursor",
  "Cognition",
  "Cartesia",
  "Notion",
  "Harvey",
  "Zoom",
  "OpenAI",
  "Gong",
  "11x",
  "Figma",
  "Decagon",
  "ElevenLabs",
  "Replit",
  "Attio",
  "Glean",
  "Muse",
  "Perplexity",
  "Clay",
  "Granola",
  "Instinct",
  "Manus",
  "Parloa",
  "Legora",
  "Lovable",
] as const;

// SDR 1's competitor screen: never email anyone at these companies.
export const SDR_COMPETITOR_COMPANIES = [
  "Neo4j",
  "Pinecone",
  "Qdrant",
  "Weaviate",
  "Zilliz",
  "Milvus",
  "Chroma",
  "Memgraph",
  "TigerGraph",
  "Zep",
  "Letta",
  "LangChain",
  "Vectorize",
  "mem0",
  "Supermemory",
  "Graphiti",
  "HydraDB",
] as const;

export const SDR_PERSONAL_EMAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
] as const;

// HydraDB's own domains: never enrol staff.
export const SDR_OWN_DOMAINS = ["hydradb.com", "hydradb.app"] as const;

// SDR 1's title filters, first pass then the wider second pass.
export const SDR_EMAIL_TITLES_PRIMARY = [
  "CTO",
  "Chief Technology",
  "Chief AI",
  "VP of Engineering",
  "VP Engineering",
  "Vice President of Engineering",
  "Head of Engineering",
  "Head of AI",
  "VP of AI",
  "Head of Data",
  "Head of Platform",
  "VP Platform",
  "Director of Engineering",
] as const;
export const SDR_EMAIL_TITLES_SECONDARY = [
  "Engineering",
  "Engineer",
  "AI",
  "Data",
  "Founder",
  "Platform",
  "Architect",
] as const;

// SDR 3's target titles, in order of preference: the exact titles first,
// then the closest equivalents used when a company has none of them.
export const SDR_LINKEDIN_TITLES_EXACT = [
  "VP of Engineering",
  "VP of Data Engineering",
  "CTO",
  "Chief AI Architect",
  "Head of Transformation",
  "Head of AI",
] as const;
export const SDR_LINKEDIN_TITLES_EQUIVALENT = [
  "Chief Technology Officer",
  "VP Engineering",
  "Vice President of Engineering",
  "Vice President, Engineering",
  "Head of Engineering",
  "Co-founder and CTO",
  "Cofounder & CTO",
  "VP Platform",
  "VP of Platform",
  "Chief AI Officer",
] as const;

// Monaco account statuses that block a LinkedIn enrolment. NURTURE is not
// in the old prompt, but Monaco's own rules exclude it (canary, 2026-10-30),
// so skipping it early keeps the slot for someone who can be reached.
export const SDR_BLOCKED_ACCOUNT_STATUSES = [
  "CUSTOMER",
  "OPPORTUNITY",
  "DISQUALIFIED",
  "CHURNED",
  "INBOUND",
  "NURTURE",
] as const;
export const SDR_EMAIL_ACCOUNT_STATUSES = ["NEW", "PROSPECTING"] as const;

// Monaco tool names a lane run may ever call. Send, SQL, merge, delete,
// campaign, template and step tools are not in it.
export const SDR_LANE_MONACO_TOOLS = [
  "get_me",
  "list_contacts",
  "get_contact",
  "list_accounts",
  "list_opportunities",
  "list_sequences",
  "list_meetings",
  "get_messages",
  "enroll_contacts_in_campaign",
  "update_sequence",
  "upsert_contact",
] as const;
export type SdrLaneMonacoTool = (typeof SDR_LANE_MONACO_TOOLS)[number];

// Monaco tools the command center calls on the owner's click, never from a
// run (sdr/campaigns.ts): listing campaigns, templates and senders, and
// launching or pausing a campaign. A lane's client refuses every one of
// them; the type of SdrLaneConfig.monacoTools cannot even name them.
export const SDR_OPERATOR_MONACO_TOOLS = [
  "list_campaigns",
  "get_campaign",
  "list_sequence_templates",
  "get_sequence_template",
  "list_users",
  "create_audience",
  "create_campaign",
  "update_campaign",
] as const;
export type SdrOperatorMonacoTool = (typeof SDR_OPERATOR_MONACO_TOOLS)[number];

export type SdrMonacoTool = SdrLaneMonacoTool | SdrOperatorMonacoTool;

export const SDR_LINEAR_OPS = [
  "viewer",
  "list_to_contact_cards",
  "count_to_contact_cards",
  "find_card",
  "comment",
  "set_stage",
  "post_project_update",
] as const;
export type SdrLinearOp = (typeof SDR_LINEAR_OPS)[number];

export type SdrLaneConfig = {
  label: string;
  title: string;
  // Fixed PT schedule, QStash's "CRON_TZ=America/Los_Angeles <cron>".
  cron: string;
  scheduleLabel: string;
  monacoTools: readonly SdrLaneMonacoTool[];
  linearOps: readonly SdrLinearOp[];
  // update_sequence actions this lane may apply.
  sequenceActions: readonly ("enqueue" | "stop")[];
  // Minutes after a missed slot that the backstop sweep still runs it.
  catchUpMinutes: number;
};

export const SDR_LANE_CONFIG: Record<SdrLaneId, SdrLaneConfig> = {
  email_outbound: {
    label: "SDR 1",
    title: "Daily email outbound",
    cron: "10,40 6-8 * * 1-5",
    scheduleLabel: "Weekdays every 30 min, 6:10 to 8:40 AM PT",
    monacoTools: [
      "get_me",
      "list_contacts",
      "list_sequences",
      "enroll_contacts_in_campaign",
      "update_sequence",
    ],
    linearOps: [],
    sequenceActions: ["enqueue"],
    catchUpMinutes: 240,
  },
  linkedin_outbound: {
    label: "SDR 3",
    title: "Tier 2 LinkedIn outbound",
    cron: "0,30 6-8 * * 1-5",
    scheduleLabel: "Weekdays every 30 min, 6:00 to 8:30 AM PT",
    monacoTools: [
      "get_me",
      "list_contacts",
      "list_accounts",
      "list_opportunities",
      "list_sequences",
      "enroll_contacts_in_campaign",
      "update_sequence",
    ],
    linearOps: ["viewer", "list_to_contact_cards", "comment"],
    sequenceActions: ["enqueue"],
    catchUpMinutes: 240,
  },
  reply_watch: {
    label: "SDR 5",
    title: "Reply and meeting watch",
    cron: "15 7-19 * * 1-5",
    scheduleLabel: "Weekdays hourly, 7:15 AM to 7:15 PM PT",
    monacoTools: [
      "get_me",
      "get_contact",
      "list_sequences",
      "list_meetings",
      "get_messages",
      "upsert_contact",
      "update_sequence",
    ],
    linearOps: ["viewer", "find_card", "comment", "set_stage"],
    sequenceActions: ["stop"],
    catchUpMinutes: 90,
  },
  daily_report: {
    label: "SDR 4",
    title: "Daily SDR report",
    cron: "45 9 * * 1-5",
    scheduleLabel: "Weekdays 9:45 AM PT",
    monacoTools: ["get_me", "list_sequences"],
    linearOps: ["viewer", "count_to_contact_cards", "post_project_update"],
    sequenceActions: [],
    catchUpMinutes: 480,
  },
};

// Daily caps, enforced by the runner before any enrolment. These are the
// defaults; the command center can lower or raise them per lane within
// SDR_LIMITS (sdr/lane-settings.ts).
export const SDR_CAPS = {
  email: {
    perRun: 10,
    // The ramp that warms the thomas@hydradb.app mailbox (7833311): the cap
    // in force on a PT date is the last step whose date is on or before it.
    ramp: [
      { from: "0000-01-01", cap: 20 },
      { from: "2026-11-09", cap: 30 },
      { from: "2026-11-16", cap: 40 },
      { from: "2026-11-23", cap: 50 },
    ],
  },
  linkedin: { perRun: 5, perDay: 15, maxCardsScreened: 36, pageSize: 12 },
} as const;

// Hard ceilings on what the command center may set per lane. A number past
// one of these is clamped, so no setting can make a lane enrol more than
// this a day or screen more than this a run.
export const SDR_LIMITS = {
  perRunMax: 25,
  perDayMax: 100,
  cooldownDaysMax: 365,
  maxScreenedMax: 100,
  lookbackDaysMax: 14,
  catchUpMinutesMax: 24 * 60,
  autoPauseAfterMax: 20,
  tokenBudgetMax: 5_000_000,
  titlesMax: 40,
  rampStepsMax: 12,
} as const;

export const SDR_SCREENING = {
  emailPageSize: 50,
  emailMaxPagesPerPass: 6,
  emailAccountCooldownDays: 30,
  linkedinAccountCooldownDays: 90,
  skipNoteCooldownDays: 30,
  // Reply watch looks back this far for started, responded and booked
  // sequences and for new meetings.
  watchLookbackDays: 2,
  watchMaxSequences: 120,
} as const;

// One run is one function invocation (maxDuration 300 s). It stops starting
// screening work this long before its deadline so the enrolment, read-back
// and Linear notes still fit.
export const SDR_TIMING = {
  runBudgetMs: 270_000,
  writeReserveMs: 75_000,
  laneLockStaleMs: 10 * 60_000,
  readbackAttempts: 4,
  readbackDelayMs: 4_000,
  monacoCallTimeoutMs: 30_000,
  linearCallTimeoutMs: 20_000,
  // Enrolments that are still pending or unknown are re-read for this long.
  reconcileLookbackDays: 3,
  autoPauseAfterFailures: 3,
} as const;

// Per-run token budget. The calibration point is the old prompt-job outbound
// run (about 1.2M tokens, docs/sdr-go-live.md); these lanes are code and call
// a model only to read replies, so a run normally uses a small fraction.
export const SDR_DEFAULT_TOKEN_BUDGET = 1_200_000;

// The reply reader's model: the owner-funded house model, routed like
// Radar's judge. No key at all: opt-outs are still caught by the rules and
// every other reply is noted as "replied".
export const SDR_REPLY_MODEL = {
  modelId: "house/kimi-k3",
  fallbackModelIds: ["house/deepseek"],
  // Thinking counts as output and comes before the one-line answer.
  maxOutputTokens: 4_000,
  callTimeoutMs: 25_000,
} as const;

export const SDR_QSTASH_SCHEDULE_PREFIX = "sdr-";
