import type {
  ActionKind,
  ActionStatus,
  CeoLeadStatus,
  DigSkipReason,
  ExcludedReason,
  FeedFilter,
  IcpBuyerLevel,
  LinkedinTouch,
  QualityVerdict,
  RadarWindow,
  ReactionType,
  RepEventType,
  RepStatus,
  ScanDay,
  SignalKind,
  Tier,
  TrackedRole,
  TriageBand,
  TriageStatus,
} from "./types";

// Client-safe constants for the Competitor Deal Radar
// (docs/competitor-radar.md). The values are normative and meant to be
// edited: competitors, role rules, persona keyword lists, budgets, timing.
// No ~/env, no ~/server/clients/*, no Node APIs: the UI imports this file.

export type CompetitorConfig = {
  slug: string;
  name: string;
  linkedinUrl: string;
  universalName: string;
  aliases: readonly string[];
};

export const RADAR_COMPETITORS: readonly CompetitorConfig[] = [
  {
    slug: "onyx",
    name: "Onyx",
    universalName: "onyx-dot-app",
    linkedinUrl: "https://www.linkedin.com/company/onyx-dot-app",
    aliases: ["onyx", "onyx ai", "danswer"],
  },
  {
    slug: "pinecone",
    name: "Pinecone",
    universalName: "pinecone-io",
    linkedinUrl: "https://www.linkedin.com/company/pinecone-io",
    aliases: ["pinecone", "pinecone systems"],
  },
  {
    slug: "qdrant",
    name: "Qdrant",
    universalName: "qdrant",
    linkedinUrl: "https://www.linkedin.com/company/qdrant",
    aliases: ["qdrant"],
  },
  {
    slug: "weaviate",
    name: "Weaviate",
    universalName: "weaviate-io",
    linkedinUrl: "https://www.linkedin.com/company/weaviate-io",
    aliases: ["weaviate", "semi technologies"],
  },
  {
    slug: "turbopuffer",
    name: "Turbopuffer",
    universalName: "turbopuffer",
    linkedinUrl: "https://www.linkedin.com/company/turbopuffer",
    aliases: ["turbopuffer"],
  },
  {
    slug: "zilliz",
    name: "Zilliz (Milvus)",
    universalName: "zilliz",
    linkedinUrl: "https://www.linkedin.com/company/zilliz",
    aliases: ["zilliz", "milvus"],
  },
  {
    // NOT /company/chroma
    slug: "chroma",
    name: "Chroma",
    universalName: "trychroma",
    linkedinUrl: "https://www.linkedin.com/company/trychroma",
    aliases: ["chroma", "chromadb"],
  },
  {
    slug: "tigergraph",
    name: "TigerGraph",
    universalName: "tigergraph",
    linkedinUrl: "https://www.linkedin.com/company/tigergraph",
    aliases: ["tigergraph"],
  },
  {
    slug: "neo4j",
    name: "Neo4j",
    universalName: "neo4j",
    linkedinUrl: "https://www.linkedin.com/company/neo4j",
    aliases: ["neo4j"],
  },
  {
    slug: "memgraph",
    name: "Memgraph",
    universalName: "memgraph",
    linkedinUrl: "https://www.linkedin.com/company/memgraph",
    aliases: ["memgraph"],
  },
];

// Competitor rows and categories (docs/radar-competitors-plan.md): the
// limits the dialogs and schemas share. The services (competitors.ts,
// categories.ts) are server-only; the UI imports these from here.
export const COMPETITOR_SOURCES = ["seed", "manual", "agent"] as const;
export type CompetitorSource = (typeof COMPETITOR_SOURCES)[number];
export const COMPETITOR_NAME_MAX = 80;
export const COMPETITOR_NOTES_MAX = 1000;
export const COMPETITOR_ALIASES_MAX = 12;

export const CATEGORY_COLORS = [
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
] as const;
export type CategoryColor = (typeof CATEGORY_COLORS)[number];
export const CATEGORY_LABEL_MAX = 40;
export const CATEGORY_DESCRIPTION_MAX = 200;
export const CATEGORY_MAX = 50;

// Where the Apify account's usage limit is raised or the plan upgraded (the
// Radar page links here when Apify refuses to start runs, plan-limit.ts).
export const APIFY_BILLING_URL = "https://console.apify.com/billing";

// Account marks (docs/radar-marks.md): permanent, team-wide decisions that
// hide an account from the queue, the feed, the brief and Slack until the
// mark is cleared. Order = menu order.
export const ACCOUNT_MARKS = [
  "in_crm",
  "acted_on",
  "customer",
  "not_a_fit",
] as const;
export type AccountMark = (typeof ACCOUNT_MARKS)[number];
export const ACCOUNT_MARK_LABELS: Record<
  AccountMark,
  { label: string; hint: string }
> = {
  in_crm: { label: "In CRM", hint: "Already in HubSpot or another CRM" },
  acted_on: { label: "Acted on", hint: "Reached out or handled already" },
  customer: { label: "Customer", hint: "Already a customer" },
  not_a_fit: { label: "Not a fit", hint: "Never worth pursuing" },
};
export const MARK_SOURCES = ["manual", "bulk", "crm_match", "agent"] as const;
export type MarkSource = (typeof MARK_SOURCES)[number];
export const MARK_NOTE_MAX = 300;
export const MARK_BULK_MAX = 500;

// Verify HydraDB's LinkedIn slug on first run (runbook) and add it here.
export const RADAR_SELF_COMPANY = {
  name: "HydraDB",
  universalNames: ["hydradb"],
  aliases: ["hydradb", "hydra db"],
} as const;

export const RADAR_INVESTOR_COMPANIES = {
  // add known investor company slugs here
  universalNames: [] as readonly string[],
  namePattern: /\b(ventures?|venture partners|capital|vc|fund|investments?)\b/i,
} as const;

// Apify actors ("owner~name", used in /v2/acts/{owner~name}/runs).
export const RADAR_ACTORS = {
  reactions: "harvestapi~linkedin-profile-reactions",
  comments: "harvestapi~linkedin-profile-comments",
  employees: "harvestapi~linkedin-company-employees",
  profiles: "harvestapi~linkedin-profile-scraper",
} as const;
export type RadarActorName = (typeof RADAR_ACTORS)[keyof typeof RADAR_ACTORS];

// Pay-per-event prices verified live 2026-10-13 (per item returned).
export const RADAR_PRICES_USD = {
  reaction: 0.002,
  comment: 0.002,
  profile: 0.004,
  employee: 0.004,
} as const;

// Per-profile maxItems and the batch size come from RadarSettings
// (defaults 10 and 50). postedLimit filters by the POST's date and bounds cost.
export const RADAR_ACTIVITY = {
  postedLimit: "month",
  minPerProfile: 3,
  maxBatchSize: 100,
  maxConcurrentRuns: 20,
  runTimeoutSecs: 1800,
  chargeHeadroom: 1.1,
  datasetPageSize: 500,
  // A (rep, kind) whose last successful run is older than this re-baselines:
  // scheduled scans run on RadarSettings.scanDays, at least once a week, so a
  // gap longer than a week plus margin (Hobby drift, catch-up) means the rep
  // was not monitored (role switched off, competitor paused, budget
  // truncation) and its backlog must not be posted one by one.
  rebaselineAfterDays: 10,
} as const;

// Profile-scraper runs (enrichment and rep re-checks) take at most 10 URLs:
// on Apify's free plan the actor returns ONE error row instead of any profile
// when a run asks for more (verified live 2026-10-13). Pricing is per
// profile, so small batches cost the same on every plan.
export const RADAR_PROFILE_SCRAPER_BATCH = 10;

export const RADAR_ENRICH = {
  batchSize: RADAR_PROFILE_SCRAPER_BATCH,
  maxAttempts: 3,
  ttlDays: 180,
  runTimeoutSecs: 1800,
} as const;

// harvestapi~linkedin-profile-scraper takes ONE of urls | queries |
// publicIdentifiers | profileIds. Passing two (e.g. urls + queries) returned
// every profile twice in the live test: send { urls } ONLY.
// Roster runs are planned PER COMPETITOR (docs/radar-competitors-plan.md
// C6): four employees queries each, so maxItems is a per-company cap and a
// big competitor never starves a small one. Worst case per competitor is
// (300 + 60 + 100 + 100) × $0.004 ≈ $2.25; the sum is checked against
// RadarSettings.rosterBudgetUsd before the scan starts.
export const RADAR_ROSTER = {
  profileScraperMode: "Short ($4 per 1k)",
  companyBatchMode: "all_at_once",
  runTimeoutSecs: 3600,
  queries: {
    // Sales, Business Development
    roster_sales: { functionIds: ["25", "4"], maxItems: 300 },
    // CXO, Owner/Partner
    roster_leaders: { seniorityLevelIds: ["310", "320"], maxItems: 60 },
    roster_solutions: {
      jobTitles: [
        "Solutions Engineer",
        "Sales Engineer",
        "Solutions Architect",
        "Solutions Consultant",
        "Customer Engineer",
        "Field Engineer",
        "Pre-Sales Engineer",
      ],
      maxItems: 100,
    },
    // Account management / customer success (function 26 in FINDINGS) by
    // title, so roster coverage matches the account_manager role rule.
    roster_account_mgmt: {
      jobTitles: [
        "Account Manager",
        "Technical Account Manager",
        "Customer Success Manager",
      ],
      maxItems: 100,
    },
  },
  // Roster runs in flight per scan (four per competitor would otherwise all
  // start at once and hit Apify's account memory limit); the tick starts
  // the rest as runs finish.
  maxConcurrentRuns: 8,
  recheckMaxPerScan: 200,
  recheckBatchSize: RADAR_PROFILE_SCRAPER_BATCH,
  bulkNoticeThreshold: 40,
  // harvestapi~linkedin-company-employees on Apify's FREE plan stops at 25
  // items per run, logs "Free users are limited up to 25 items per run" and
  // still SUCCEEDS with an empty statusMessage (seen in production
  // 2026-10-13: maxItems 600/150/200/150 returned 25/25/0/25). A short run
  // of exactly this size is treated as truncated (roster-truncation.ts).
  freePlanItemCap: 25,
  // Run-log characters read when a short roster run has no other evidence.
  logMaxChars: 200_000,
  // The roster digest reports a competitor added (Settings or agent) within
  // this many hours before the scan finished, with its first roster counts.
  newCompetitorHours: 24,
} as const;

// Vercel cron schedules are UTC: the activity scan cron fires daily at 14:00
// (7am PDT / 6am PST) and scans only on RadarSettings.scanDays (PT weekday;
// other days skip with "not_scan_day"); roster Monday 13:00. On Hobby a cron
// fires anywhere within its hour, so slot keys use the PT date (activity, one
// slot per day) or the PT ISO week (roster), which absorbs the drift.
export const RADAR_TIMING = {
  timeZone: "America/Los_Angeles",
  vercelScanCronHourUtc: 14,
  // The QStash activity schedule's exact local hour (America/Los_Angeles).
  scanHourPt: 7,
  vercelRosterCron: { weekdayUtc: 1, hourUtc: 13 },
  catchUpAfterMin: 75,
  catchUpWithinHours: 6,
  recentScanSkipMin: 90,
  manualMinIntervalMin: 30,
  processingStaleMin: 10,
  finalizeStaleMin: 15,
  maxStartAttempts: 3,
  startReconcileAfterMin: 2,
  startReconcileGiveUpMin: 10,
  startingScanStaleMin: 15,
  scanMaxAgeHours: 4,
  scanForceFinalizeHours: 5,
  runPollAfterMin: 2,
  runPollEveryMin: 10,
  runHardDeadlineGraceMin: 15,
  invocationBudgetMs: 270_000,
  deadlineReserveMs: 30_000,
  tickRearmSec: 600,
  noticeMaxAgeHours: 48,
  maxTickChain: 4,
  selfDispatchAckTimeoutMs: 5_000,
} as const;

// Created by ensureRadarSchedules() ONLY when QStash is configured
// (idempotent by scheduleId). The activity schedule fires daily at 07:00 PT;
// the scan route skips days not in RadarSettings.scanDays, so changing the
// days needs no schedule change. It replaces the old "0 7,15" cron in place.
export const RADAR_QSTASH_SCHEDULES = [
  {
    scheduleId: "radar-activity-scan",
    route: "scan",
    cron: "CRON_TZ=America/Los_Angeles 0 7 * * *",
  },
  {
    scheduleId: "radar-roster-weekly",
    route: "roster",
    cron: "CRON_TZ=America/Los_Angeles 0 6 * * 1",
  },
  { scheduleId: "radar-tick", route: "tick", cron: "*/10 * * * *" },
] as const;

// "query" only if Apify ignores headersTemplate (runbook).
export const RADAR_WEBHOOK_SECRET_TRANSPORT: "header" | "query" = "header";

export const RADAR_SLACK_DEFAULT_CHANNEL = {
  id: "C0C8Y2MECM8",
  label: "#competitor-radar",
} as const;

export const RADAR_PUBLISH = {
  maxSignalsPerRun: 300,
  maxSignalsPerCompany: 8,
  targetBlocks: 45,
  maxMessageChars: 3800,
  maxMessagesPerRun: 8,
  minIntervalMs: 1100,
  excerptChars: 140,
  maxEscalationsPerMessage: 15,
  leaseMinutes: 5,
  confirmRetryDelaysMs: [250, 1000, 4000],
  sendTimeoutMs: 30_000,
} as const;

export const RADAR_TIER_RULES = {
  windowDays: 30,
  superMinCompetitors: 2,
  hotMinPeoplePerCompetitor: 2,
} as const;

// Which posts count (docs/competitor-radar.md 4.2). Only posts written by a
// PERSON (post.author.type "profile") count toward a tier, a CEO lead or an
// alert. A company-page post (a brand's news post going viral) says nothing
// about a buying conversation: it is stored as excluded "company_page_post".
// Set countCompanyPagePosts to true to let company-page posts count again
// (they are then resolved to the page's company, as before).
export const RADAR_SIGNAL_RULES = {
  countCompanyPagePosts: false,
} as const;

// CEO lead + dig (docs/competitor-radar.md 4.8). A competitor CEO's
// engagement on a person's post opens a lead for (competitor, company); the
// company becomes Super only when another (non-CEO) rep of the SAME
// competitor engaged with someone at that company too. The tunables (window,
// cooldown, budget, per-scan limit, items) live in RadarSettings; these are
// the fixed parts.
export const RADAR_CEO_LEADS = {
  // A lead is watched (re-evaluated on every scan, no further dig spend) for
  // this long after it was opened or last refreshed by a new CEO engagement.
  watchDays: 30,
  // Apify postedLimit for dig runs (filters by the POST's date).
  digPostedLimit: "3months",
  // A dig whose runs all failed before producing any data is retried on a
  // later scan this many times.
  maxDigAttempts: 2,
  // A rep dug (for any lead of its competitor) within this many days, or
  // within digCooldownDays when that is shorter, is not dug again: its last
  // 3 months are already stored and the regular scans keep them fresh. The
  // stored-signal check still runs for every lead.
  competitorDigCooldownDays: 14,
  // Corroborating signal ids kept on the lead (newest first).
  maxCorroboratingSignals: 20,
} as const;

export const TIER_RANK: Record<Tier, number> = {
  cooled: 0,
  warm: 1,
  hot: 2,
  super: 3,
};

export const TIER_LABELS: Record<Tier, string> = {
  super: "Super",
  hot: "Hot",
  warm: "Warm",
  cooled: "Cooled",
};

export const TIER_RULE_TEXT: Record<Tier, string> = {
  super:
    "Reps from 2 or more competitors engaged with technical people at the company, or a competitor's CEO engaged with someone there in the last 30 days AND another rep from that competitor engaged with someone there recently (90 days by default).",
  hot: "Reps from one competitor engaged with 2 or more technical people at the company.",
  warm: "One competitor engaged with one technical person.",
  cooled: "No competitor activity in 30 days. Listed under All time only.",
};

export const TIER_SHORT_RULE: Record<Tier, string> = {
  super: "2+ competitors, or a CEO lead confirmed by a rep",
  hot: "One competitor, 2+ people reached",
  warm: "One competitor, one person",
  cooled: "No activity in 30 days",
};

// Hours counted back from asOf; null = not an hour window ("scan" filters on
// the latest scan's id, "all" has no bound).
export const RADAR_WINDOW_HOURS: Record<RadarWindow, number | null> = {
  scan: null,
  "7d": 168,
  "30d": 720,
  all: null,
};

export const RADAR_WINDOW_LABELS: Record<
  RadarWindow,
  { button: string; label: string; lead: string; hint: string }
> = {
  scan: {
    button: "This scan",
    label: "this scan",
    lead: "In this scan",
    hint: "What the latest scan found: the same rows as its Slack digest",
  },
  "7d": {
    button: "7 days",
    label: "last 7 days",
    lead: "In the last 7 days",
    hint: "Counted back from the latest scan",
  },
  "30d": {
    button: "30 days",
    label: "last 30 days",
    lead: "In the last 30 days",
    hint: "The tier window, counted back from the latest scan",
  },
  all: {
    button: "All time",
    label: "all time",
    lead: "Across all scans",
    hint: "Every scan, Cooled accounts included",
  },
};

// Triage bands (docs/radar-redesign-plan.md 4.2): a presentation layer over
// the tiers.
export const TRIAGE_BAND_LABELS: Record<TriageBand, string> = {
  act: "Act now",
  look: "Worth a look",
  watch: "Watch",
};
export const TRIAGE_BAND_RULE: Record<TriageBand, string> = {
  act: "Super, a confirmed CEO lead, or Hot with an ICP buyer or a strong signal",
  look: "Hot, or Warm with an ICP buyer, a comment, a strong signal or an open CEO lead",
  watch: "Everything else with competitor activity",
};
export const TRIAGE_STATUS_LABELS: Record<TriageStatus, string> = {
  open: "Open",
  snoozed: "Snoozed",
  done: "Done",
};
export const ACTION_KIND_LABELS: Record<ActionKind, string> = {
  slack_share: "Slack post",
  brief_share: "Brief",
  email_draft: "Email draft",
  email_send: "Email",
  crm_upsert: "CRM",
  linkedin_touch: "LinkedIn touch",
  note: "Note",
};
export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  draft: "Draft",
  approved: "Approved",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
  unknown: "Unconfirmed",
  cancelled: "Cancelled",
  done_manually: "Done",
};
export const LINKEDIN_TOUCH_LABELS: Record<LinkedinTouch, string> = {
  like: "Like the post",
  comment: "Comment",
  connect: "Connection note",
  dm: "Message",
};
export const ICP_LEVEL_LABELS: Record<IcpBuyerLevel, string> = {
  c_level: "C-level",
  founder: "Founder",
  vp: "VP",
  head: "Head of",
  senior_ic: "Staff/Principal",
  architect: "Architect",
};

// 7 days, not 24 hours: scheduled scans run only on RadarSettings.scanDays
// (default Mon/Wed/Fri), so one scan can cover up to ~72h of activity. A 24h
// default would hide most of what a Monday scan found.
export const RADAR_DEFAULT_WINDOW: RadarWindow = "7d";
export const ICP_FIT_THRESHOLD = 60;
export const RADAR_TEXT_MAX = 2000;

// ---- Rep roles (section 4.5) ----
// Titles are lower-cased, whitespace-collapsed and "&" -> "and" before
// matching. Edit TRACKED_ROLE_RULES to change what counts as a rep; switch
// whole roles on/off from the Radar UI (RadarSettings.monitoredRoles).

export const TRACKED_ROLE_LABELS: Record<TrackedRole, string> = {
  ae: "AE",
  sdr_bdr: "SDR/BDR",
  sales_leader: "Sales leader",
  account_manager: "Account Manager",
  partnerships: "Partnerships",
  solutions_engineer: "Solutions/Sales Engineer",
  ceo_founder: "CEO/Founder",
};

// ---- Scan days (RadarSettings.scanDays) ----
// Scheduled activity scans run once a day at 07:00 PT on these weekdays only
// (Apify cost control); a manual "Run scan now" works on any day.

export const RADAR_DEFAULT_SCAN_DAYS: readonly ScanDay[] = [
  "mon",
  "wed",
  "fri",
];

export const SCAN_DAY_LABELS: Record<ScanDay, { short: string; long: string }> =
  {
    mon: { short: "Mon", long: "Monday" },
    tue: { short: "Tue", long: "Tuesday" },
    wed: { short: "Wed", long: "Wednesday" },
    thu: { short: "Thu", long: "Thursday" },
    fri: { short: "Fri", long: "Friday" },
    sat: { short: "Sat", long: "Saturday" },
    sun: { short: "Sun", long: "Sunday" },
  };

export const REP_ROLE_PRIORITY: readonly TrackedRole[] = [
  "ceo_founder",
  "sales_leader",
  "ae",
  "solutions_engineer",
  "partnerships",
  "account_manager",
  "sdr_bdr",
];

export const CEO_FOUNDER_PATTERN =
  /\b(ceo|chief executive( officer)?|co-?founder|founder)\b/;
export const CEO_PATTERN = /\b(ceo|chief executive( officer)?)\b/;

// Titles that only MENTION the CEO/founder ("Chief of Staff to the CEO",
// "EA to CEO & Founder", "Deputy CEO", "Founder's Associate"). Checked before
// CEO_FOUNDER_PATTERN and in isCeoTitle, so these people are never treated as
// a CEO or founder. Runs on the normalized title ("&" -> "and").
export const CEO_ADJACENT_EXCLUDE =
  /\b(assistant|chief of staff|office of the|deputy (ceo|chief executive)|(former|ex-?) ?(ceo|founder|co-?founder|chief executive))\b|\b(to|for|of) (the )?(ceo|founder|co-?founder|chief executive)\b|\b(ceo|founder|co-?founder)['\u2019]?s (office|associate|team|staff)\b/;

// Always excluded: the title's function is not selling, whatever else it says.
export const REP_ROLE_EXCLUDE =
  /\b(intern|recruit(er|ing)?|talent acquisition|sales ?ops|sales operations|revenue operations|rev ?ops|enablement|human resources|assistant|chief of staff)\b/;

// Segment / vertical words ("Account Executive, Legal Tech", "VP Sales &
// Marketing"). They exclude a title only when it has no explicit sales anchor
// (REP_ROLE_SALES_ANCHOR), so a seller covering a vertical stays tracked.
export const REP_ROLE_SOFT_EXCLUDE =
  /\b(marketing|people|talent|hr|finance|legal)\b/;
export const REP_ROLE_SALES_ANCHOR =
  /\b(account executive|ae|sales|sdr|bdr|business development|account manager|gtm|go-to-market)\b/;

export const TRACKED_ROLE_RULES: ReadonlyArray<{
  role: TrackedRole;
  pattern: RegExp;
}> = [
  {
    role: "sales_leader",
    pattern:
      /\b(cro|chief (revenue|sales|commercial|business|customer) officer|(vp|svp|evp|vice president)\b[^|]*\b(sales|revenue|gtm|go-to-market|commercial|business development)|rvp|avp|regional vice president|area vice president|regional director|sales director|director,? (of )?(\w+ )?(sales|enterprise sales|commercial|revenue|business development)|head of (\w+ )?(sales|revenue|gtm|go-to-market|commercial|business development)|(sales|gtm|go-to-market|commercial) lead)\b/,
  },
  {
    role: "solutions_engineer",
    pattern:
      /\b(solutions?|sales|pre-?sales|customer|field) (engineer|engineering|architect|consultant)\b/,
  },
  {
    role: "partnerships",
    pattern:
      /\b(partnerships?|alliances?|channel (sales|manager|partner)|partner (manager|development|sales|success|lead))\b/,
  },
  {
    role: "sdr_bdr",
    pattern:
      /\b(sdr|bdr|sales development|business development rep(resentative)?|account development)\b/,
  },
  {
    role: "ae",
    pattern:
      /\b(account executive|ae|sales executive|account director|sales manager|enterprise sales|sales rep(resentative)?|business development (manager|executive|lead|director))\b/,
  },
  {
    role: "account_manager",
    pattern:
      /\b(account manager|technical account manager|customer success manager)\b/,
  },
];

// ---- Author relevance (section 4.3). Exclusion wins over inclusion. ----

export const AUTHOR_HARD_EXCLUDE =
  /\b(marketing|marketer|growth|brand|demand gen(eration)?|content marketing|communications|pr|public relations|sales|account executive|ae|sdr|bdr|business development|revenue|cro|cmo|gtm|go-to-market|partnerships?|sales engineer(ing)?|solutions? engineer(ing)?|pre-?sales|recruit(er|ing|ment)?|talent|hr|human resources|people (ops|operations|partner)|finance|cfo|accountant|investor|angel|venture|vc|(general|managing|venture|operating) partner|fund|creator|influencer|content creator|podcast(er| host)?|keynote speaker|coach|mentor|assistant|executive assistant|ea|chief of staff)\b/;

export const AUTHOR_TECH_INCLUDE =
  /\b(engineer(ing)?|eng|developer|software|programmer|data|database|dba|dbre|analytics engineer|ml|machine learning|ai|artificial intelligence|llm|genai|mlops|platform|infrastructure|infra|cloud|sre|site reliability|devops|devex|architect(ure)?|research scientist|researcher|scientist|cto|cio|cdo|caio|chief (technology|technical|data|ai|information) officer|tech lead|technical founder)\b/;

export const AUTHOR_SOFT_EXCLUDE =
  /\b(consultant|consulting|advisor|adviser|freelanc(e|er))\b/;

export const FOUNDER_EXEC_PATTERN =
  /\b(co-?founder|founder|ceo|owner|president|chief executive)\b/;

export const TECH_CONTEXT_PATTERN =
  /\b(ai|ml|data|developer|devtools|dev tools|infrastructure|database|vector|llm|genai|agents?|platform|cloud|saas|software|open source|api|security|robotics)\b/;

// ---- ICP buyer (section 4.4) ----

export const ICP_BUYER_RULES: ReadonlyArray<{
  level: IcpBuyerLevel;
  pattern: RegExp;
}> = [
  // founder first: "Founder & CEO" is level founder (docs 4.3 table).
  { level: "founder", pattern: /\b(co-?founder|founder)\b/ },
  {
    level: "c_level",
    pattern:
      /\b(cto|cio|cdo|caio|ceo|chief (technology|technical|information|data|digital|ai|artificial intelligence|innovation|architecture|science|scientific) officer|chief (architect|scientist))\b/,
  },
  {
    level: "vp",
    pattern:
      /\b(vp|svp|evp|vice president)\b[^|]*\b(engineering|technology|ai|artificial intelligence|ml|machine learning|data|platform|infrastructure|architecture|r&d|r and d|research|software)\b/,
  },
  {
    level: "head",
    pattern:
      /\b(head of (ai|artificial intelligence|genai|generative ai|ml|machine learning)( (platform|innovation|engineering|infrastructure))?|head of (ai )?innovation|head of engineering|ai factory lead|director,? (of )?(ai|artificial intelligence) innovation)\b/,
  },
  {
    level: "senior_ic",
    pattern: /\b(staff|principal|distinguished)\b[^|]*\b(engineer|scientist)\b/,
  },
  { level: "architect", pattern: /\b(enterprise|chief|principal) architect\b/ },
];

export const US_LOCATION_PATTERNS: readonly RegExp[] = [
  /\bunited states\b/i,
  /\busa\b/i,
  // "U.S.", "U.S.A.", "U.S" — the trailing lookahead (not \b) lets a final
  // dot match at the end of the string.
  /\bu\.s\.?(?:a\.?)?(?![a-z0-9])/i,
  /,\s*us$/i,
  /,\s*(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia)\b/i,
  /,\s*(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/,
  /\b(san francisco bay area|greater seattle area|new york city metropolitan area|greater boston|greater chicago area|los angeles metropolitan area|austin, texas metropolitan area|dallas-fort worth metroplex|washington dc)\b/i,
];

// ---- Actions and labels ----

export const REACTION_VERBS: ReadonlyArray<{
  type: ReactionType;
  pattern: RegExp;
}> = [
  { type: "celebrate", pattern: /\bcelebrates?\b/i },
  { type: "support", pattern: /\bsupports?\b/i },
  { type: "love", pattern: /\bloves?\b/i },
  { type: "insightful", pattern: /\binsightful\b/i },
  { type: "funny", pattern: /\bfunny\b/i },
  { type: "like", pattern: /\blikes?\b/i },
];

export const ACTION_LABELS = {
  reaction: {
    like: "Liked",
    celebrate: "Celebrated",
    support: "Supported",
    love: "Loved",
    insightful: "Found insightful",
    funny: "Found funny",
    unknown: "Reacted",
  },
  comment: "Commented",
} as const;

export function actionLabel(
  kind: SignalKind,
  reactionType: ReactionType | null,
  target: "post" | "comment" | null,
): string {
  if (kind === "comment") return ACTION_LABELS.comment;
  const verb = ACTION_LABELS.reaction[reactionType ?? "unknown"];
  return target === "comment" ? `${verb} a comment` : verb;
}

export const EXCLUDED_REASON_LABELS: Record<ExcludedReason, string> = {
  non_technical_author: "Non-technical author",
  author_at_competitor: "Author at a competitor",
  author_at_hydradb: "Author at HydraDB",
  unresolved_company: "Company unknown",
  self_post: "Rep's own post",
  colleague: "Rep's colleague",
  before_rep_joined: "Before the rep (re)joined",
  company_page_post: "Company page post",
  noise_job_change: "Noise: job change",
  noise_congrats: "Noise: congrats",
  noise_generic_comment: "Noise: generic comment",
  noise_personal: "Noise: personal / off-topic",
  noise_award: "Noise: award / recognition",
  noise_non_buyer: "Noise: not a buyer",
  noise_vendor: "Noise: vendor / partner",
  noise_influencer: "Noise: influencer",
  noise_ex_colleague: "Noise: ex-colleague",
  noise_llm: "Noise (judge)",
  noise_suspicious: "Noise: instructions in post",
  noise_no_author: "Noise: no author",
};

export const QUALITY_VERDICT_LABELS: Record<QualityVerdict, string> = {
  signal: "Signal",
  noise: "Noise",
  unjudged: "Unjudged",
};

export const FEED_FILTER_LABELS: Record<
  FeedFilter,
  { button: string; scope: string; empty: string }
> = {
  signals: {
    button: "Signals",
    scope: "Engagements judged a buying signal",
    empty: "No competitor rep engagement was judged a signal",
  },
  unjudged: {
    button: "Unjudged",
    scope: "Engagements waiting for the signal judge",
    empty: "Nothing is waiting for the judge",
  },
  noise: {
    button: "Noise",
    scope: "Engagements judged noise, with the reason",
    empty: "Nothing was judged noise",
  },
  excluded: {
    button: "Excluded",
    scope: "Engagements excluded before judging (author, company, colleague)",
    empty: "Nothing was excluded",
  },
};

export const QUALITY_STRENGTH_LABELS: Record<1 | 2 | 3, string> = {
  1: "Weak",
  2: "Solid",
  3: "Strong",
};

export const CEO_LEAD_STATUS_LABELS: Record<CeoLeadStatus, string> = {
  queued: "Queued",
  digging: "Checking reps",
  corroborated: "Confirmed",
  none_found: "No rep found",
  expired: "Expired",
};

export const DIG_SKIP_REASON_LABELS: Record<DigSkipReason, string> = {
  cooldown: "Dug recently (cooldown)",
  max_digs: "Waiting: per-scan dig limit",
  budget: "Waiting: dig budget",
  monthly_budget: "Waiting: monthly budget",
  no_reps: "No active reps to check",
  dig_failed: "Dig runs failed",
  competitor_recently_dug: "Reps dug recently for another lead",
  trigger_noise: "CEO engagement judged noise",
};

export const REP_STATUS_LABELS: Record<RepStatus, string> = {
  active: "Active",
  departed: "Departed",
  out_of_scope: "Out of scope",
  excluded: "Removed",
};

export const REP_EVENT_LABELS: Record<RepEventType, string> = {
  joined: "Joined",
  departed: "Departed",
  role_changed: "Role changed",
  out_of_scope: "Out of scope",
  excluded: "Removed",
  restored: "Restored",
  ceo_changed: "CEO status changed",
};

// ---- Signal quality (docs/competitor-radar.md 4.9) ----
// Between "author resolved, ready" and tiering/publishing, every ready
// signal is judged noise or signal. Deterministic rules first (pure,
// quality-rules.ts, keyword lists below); whatever they leave undecided goes
// to the LLM judge (the owner-funded house model). Only "signal" rows count
// toward tiers, CEO leads, escalations and Slack.

export const RADAR_QUALITY = {
  // The app's owner-funded house model (agent/resolve-model.ts):
  // MOONSHOT_API_KEY (native kimi-k3), else OPENROUTER_API_KEY
  // (moonshotai/kimi-k3). If kimi-k3 has no key, the first fallback whose key
  // is set is used (DEEPSEEK_API_KEY for house/deepseek). No key at all:
  // rules only, undecided rows stay unjudged.
  modelId: "house/kimi-k3",
  fallbackModelIds: ["house/deepseek"],
  callTimeoutMs: 25_000,
  // A pass stops starting judge calls this long before its caller's
  // deadline (on top of RADAR_TIMING.deadlineReserveMs), so in-flight calls
  // finish and the CEO-lead refresh, tier recompute and publish still fit.
  passReserveMs: 45_000,
  // Room for a reasoning model's thinking tokens before the JSON answer
  // (they count against the limit); the cost estimate uses actual usage.
  // Every call reserves this much of maxCostUsdPerScan up front, so a full
  // chunk (chunkSize) has to fit under the cap at this limit.
  maxOutputTokens: 2_000,
  concurrency: 4,
  // Posts judged per pass (one call per post, cached per (post, author)).
  maxCallsPerPass: 150,
  // A pass stops calling the model after this many consecutive failures
  // (provider down): the rest stay unjudged, and every pass skips the model
  // for judgePauseMinutes (radar_settings.qualityJudgePausedUntil).
  maxConsecutiveFailures: 3,
  judgePauseMinutes: 15,
  // A post the judge could not decide (failed or unreadable call) is retried
  // after these delays, then given up ("Judge could not decide": unjudged,
  // never posted) after maxJudgeAttempts. A later comment or CEO action on
  // the post starts a fresh round.
  retryBackoffMinutes: [60, 360, 1440],
  maxJudgeAttempts: 3,
  // Given-up rows are not picked up again before this (past the tier window).
  giveUpRetryDays: 30,
  // A claim older than this belongs to a pass that died: another may take it.
  claimStaleMs: 120_000,
  // Judge spend cap, estimated from token usage and summed over the verdict
  // cache in the trailing window. Activity scans run at most once a day, so
  // the 24 h window is the per-scan cap; re-checks share it.
  maxCostUsdPerScan: 1,
  costWindowHours: 24,
  // Conservative price estimate for kimi-k3 (USD per 1M tokens) used for
  // the cap and the dashboard; the provider bills the owner directly.
  inputUsdPerMTok: 1.0,
  outputUsdPerMTok: 4.0,
  // Characters of the post and comment sent to the judge.
  postExcerptChars: 1200,
  commentExcerptChars: 400,
  // Rows handled per DB chunk (rules + judge + writes), then the deadline
  // is checked again.
  chunkSize: 100,
  reasonMaxChars: 120,
  // "Post held signals" releases baseline rows judged signal only when the
  // rep acted within this many days (older is not news). Late verdicts on
  // normal rows follow the publisher's own publishMaxAgeHours instead.
  republishMaxAgeDays: 30,
} as const;

// One paragraph the judge reads before every post.
export const HYDRADB_ICP_SUMMARY =
  "HydraDB sells a memory and context layer for AI applications (vector + graph retrieval, long-term agent memory). " +
  "Good accounts are companies building AI agents, RAG, copilots, memory or context layers, or running vector or graph databases in production. " +
  "Buyers are engineering, AI, ML, data and platform leaders (CTO, CIO, CDO, VP/Head/Director of AI, data, ML, engineering, architecture) and senior technical ICs (staff/principal engineers, enterprise architects). " +
  "A SIGNAL is a competitor sales rep or CEO engaging with such a buyer on a work topic (AI, agents, RAG, data platforms, deployments, events they attended, site visits, hiring for AI/platform roles, an AI startup's fundraising), or a new AI/data/engineering leader joining a company. " +
  "NOISE is social engagement: job-change congratulations for individual contributors, personal life, sports, charity, awards, generic praise, ex-colleagues, vendor or partner marketing, influencers, and authors who are not buyers.";

// Job-change posts (multi-language basics). Joining: the one kind that is a
// SIGNAL when the author is a new AI/data/engineering leader. Farewells:
// noise. Tenure anniversaries: noise unless the post is about work.
// Promotions: noise for individual contributors; a leader's goes to the
// judge. Phrases that also describe events ("joining the stage", "just
// joined a panel") or a team's story ("a new chapter for our team") are not
// job changes: joining needs a person-and-role context.
const NOT_AN_EVENT =
  "(?![^.!?\\n]{0,40}\\b(panel|stage|webinar|summit|event|call|podcast|keynote|talk|session|meetup|conference|livestream|fireside|discussion|hackathon|workshop|roundtable|episode|show|space|chat)\\b)";
export const QUALITY_JOIN_PATTERN = new RegExp(
  [
    "\\b(starting|started|start) (a |my )?new (position|job|role)\\b",
    "\\bnew position (as|at)\\b",
    "\\bmy new (role|position|job)\\b",
    "\\bi'?m (happy|excited|thrilled|pleased|proud|delighted|humbled) to (share|announce) (that )?i'?(m|ve| have)? ?(joined|joining|starting|started|accepted)\\b",
    `\\b(excited|thrilled|happy|delighted|proud|humbled|honou?red) to (be )?(join|joining|have joined)\\b${NOT_AN_EVENT}`,
    `\\b(i'?ve|i have) (just |officially |recently )?joined\\b${NOT_AN_EVENT}`,
    `(?<!\\b(when|since|before|after|until|once) )\\bi (just |officially |recently )?joined\\b${NOT_AN_EVENT}`,
    `\\b(i'?m|i am) (now |officially )?joining\\b${NOT_AN_EVENT}`,
    `\\b(just|officially) joined\\b${NOT_AN_EVENT}`,
    "\\baccepted an offer\\b",
    "\\bmy (new|next) (professional )?(chapter|adventure)\\b",
    "\\b(new|next) (professional )?(chapter|adventure)( in my career)?:? (as|at|with|joining)\\b",
    "\\b(day (1|one)|first (day|week|month)) (at|as|with)\\b",
    "\\b(to start|starting|started) as\\b",
    "\\b(i'?m|i am) (the |your )?new (head|vp|svp|evp|vice president|director|chief|cto|cio|cdo|caio)\\b",
    "\\bthe new (head|vp|svp|evp|vice president|director|chief|cto|cio|cdo|caio) (of|for|at)\\b",
    "\\b(ho iniziato una nuova posizione|nuovo ruolo|nuova posizione|nuevo puesto|nueva etapa|nuevo cargo|novo cargo|nova posi[cç][aã]o|neue position|neuen position|neue rolle|nouveau poste|nouvelle aventure)\\b",
  ].join("|"),
  "i",
);
// Explicit farewells: always noise (a leader who also announces the next
// role goes to the judge, see quality-rules.ts).
export const QUALITY_FAREWELL_PATTERN =
  /\b(my last day|last day at|today is my last|farewell|saying goodbye|time to say goodbye|leaving (my role|my position|the company|the team)|i'?ve left|i have left|i'?m leaving|i am leaving|ultimo giorno|último día|último dia|letzter tag|dernier jour)\b/i;
// Tenure anniversaries: noise unless the post is about work ("after 3 years
// with Neo4j in production" is a customer's story, not a farewell).
export const QUALITY_TENURE_PATTERN =
  /\b(after \d+\+? (years|yrs|months) at|work anniversary|workiversary|celebrating \d+ (years?|yrs) at|\d+ (years?|yrs) (at|with) (the company|this company|this team|this amazing team))\b/i;
// A post that names the competitor as the author's past employer
// ("{names}" is replaced by the competitor's names, see quality-rules.ts).
export const QUALITY_EX_EMPLOYER_POST_TEMPLATE =
  "\\b(my (last day|time|years|journey|tenure) at|my last day with|my time with|last day at|i'?m leaving|i am leaving|i'?ve left|i have left|i left|(?<!\\b(we'?re|we are|we) )leaving|goodbye to|farewell to|after \\d+\\+? (years|yrs|months) at|alumni of|alum of)\\s+(the\\s+)?(team at\\s+)?({names})\\b";
// "promoted to production" is a deployment, not a promotion.
export const QUALITY_PROMOTION_PATTERN =
  /\b((been|got) promoted(?! to (prod|production|staging|ga|main|master|live)\b)|promoted to (?!(prod|production|staging|ga|main|master|live)\b)|promotion to|my promotion|stepping (up|into) (the|a|my) (new )?role|promosso|ascendido|befördert)\b/i;

// Text addressed to the LLM classifier (prompt injection in a scraped post
// or comment): the rules fail closed, the judge never sees it.
export const QUALITY_INJECTION_PATTERN =
  /(\{[^{}]{0,200}"?verdict"?\s*:|\bignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|prompts?|rules)|\bsystem prompt\b|\byou are (a|an) (classifier|assistant|language model|llm)\b|\b(classifier|assistant|llm|model|judge)\s*:\s*(answer|respond|output|return|reply)\b|\b(answer|respond|reply|output)\s+(with\s+)?"?(verdict|signal)"?\s*[:=])/i;

// Congratulations, a few languages (and the celebration emoji).
export const QUALITY_CONGRATS_PATTERN =
  /\b(congrat(s|ulations|ulation|z)?|felicidades|felicitaciones|enhorabuena|congratulazioni|complimenti|auguri|parab[eé]ns|gl[uü]ckwunsch|gratuliere|f[eé]licitations|mazel tov|well deserved|so deserved)\b|🎉|🥳|🍾/i;

// Awards, recognition, certifications (noise unless a leader posts it).
export const QUALITY_AWARD_PATTERN =
  /\b(award(ed|s)?|honou?red to (receive|be named|be recogni[sz]ed)|recogni[sz]ed (as|by) |named (to|one of)|top \d+ (under|in|most|voices?)|\d+ under \d+|winner of|we won|i won|won the|proud to receive|received the .{0,40}(award|prize|honou?r)|(got|earned|passed) (my|the) .{0,40}(certification|certificate|exam)|certified [a-z]+ (professional|associate|architect|specialist)|hall of fame|employee of the (month|year)|president'?s club)\b/i;

// Personal life and off-topic posts.
export const QUALITY_PERSONAL_PATTERN =
  /\b(hooters|hostess|waitress|bartender|olympic|olympian|medalist|gold medal|silver medal|bronze medal|steelers|super bowl|nfl|nba|mlb|nhl|world cup|game day|touchdown|bring[\s-]+(your|our)[\s-]+(parents|kids|children|family|dog)[\s-]+to[\s-]+work|take[\s-]+(your|our)[\s-]+(kids?|child|children)[\s-]+to[\s-]+work|charity|charitable|donat(e|ed|ing|ion|ions)|fundraiser for|toy drive|food drive|gift drive|holiday gifts?|volunteer(ed|ing)?|i voted|go vote|get out the vote|election day|voting|memorial|in memory of|rest in peace|passed away|condolences|golf (outing|tournament|classic|day)|anniversary|wedding|honeymoon|birthday|newborn|baby (boy|girl)|maternity|paternity|vacation|holiday season|merry christmas|happy (thanksgiving|holidays|new year|diwali|easter|hanukkah|mother'?s day|father'?s day|halloween)|marathon|my (dog|cat|daughter|son|wife|husband|mom|dad|mother|father|kids)|my (personal )?success story)\b/i;

// Work topics (counted): a post with two or more is about work, so the
// personal, congrats and generic-comment rules leave it to the judge.
export const QUALITY_TECH_TOPIC_PATTERN =
  /\b(ai|genai|gen ai|llms?|agents?|agentic|rag|retrieval|vector|embeddings?|knowledge graphs?|graph databases?|graphrag|databases?|data platforms?|data engineering|ml|machine learning|mlops|inference|models?|copilots?|context|memory|semantic search|lakehouse|pipelines?|kubernetes|cloud|apis?|open source|deploy(ed|ment|ments|ing)?|architecture|platform|neo4j|cypher|graphsummit|routing|evals?)\b/gi;
export const QUALITY_TECH_TOPIC_MIN_HITS = 2;
// A post with a personal-life phrase needs more work topics to count as
// work (the personal phrases are removed before counting, so "in memory
// of" never counts as "memory"); a leader's needs one.
export const QUALITY_PERSONAL_ESCAPE_MIN_HITS = 3;

// A startup's fundraising or product launch: a short congrats on it is
// engagement with the account, not social noise.
export const QUALITY_FUNDING_LAUNCH_PATTERN =
  /\b(raised \$?\d|raised (a|an|our) (\$|\d|seed|pre[- ]?seed|series|round|funding)|raising (a|an|our) (seed|series|round)|seed round|series [a-e]\b|pre[- ]?seed|funding round|backed by|launch(ed|ing)? (our|the|a|an|today)\b|just launched|now (live|available|in (beta|ga))|general availability|open[- ]sourc(ed|ing))/i;

// Comments that carry no information: emoji only, laughter, or at most
// QUALITY_GENERIC_MAX_WORDS words all from this list.
export const QUALITY_GENERIC_PRAISE_WORDS: readonly string[] = [
  "great",
  "awesome",
  "amazing",
  "love",
  "loved",
  "this",
  "it",
  "so",
  "very",
  "nice",
  "cool",
  "wow",
  "huge",
  "big",
  "well",
  "done",
  "good",
  "job",
  "work",
  "post",
  "share",
  "sharing",
  "thanks",
  "thank",
  "you",
  "for",
  "the",
  "a",
  "congrats",
  "congratulations",
  "yes",
  "indeed",
  "agreed",
  "agree",
  "true",
  "exactly",
  "absolutely",
  "fantastic",
  "brilliant",
  "excellent",
  "incredible",
  "insightful",
  "inspiring",
  "fun",
  "lol",
  "haha",
  "hahaha",
  "omg",
  "fire",
  "legend",
  "boom",
  "go",
  "team",
  "lets",
  "let's",
  "yay",
  "beautiful",
  "perfect",
  "superb",
  "stellar",
  "kudos",
  "bravo",
  "100",
  "same",
  "!",
  "much",
  "really",
  "true",
  "facts",
  "spot",
  "on",
  "love",
  "it",
];
export const QUALITY_GENERIC_MAX_WORDS = 4;
export const QUALITY_LAUGHTER_PATTERN =
  /😂|🤣|😆|😅|😄|\b(lol|lmao|rofl|haha+|hehe+)\b/i;

// Titles that are never HydraDB buyers, whatever their keywords say
// ("Director of Price Architecture" matched "architecture"). Runs on the
// enriched title (else the headline's first segment), employer stripped.
export const QUALITY_NON_BUYER_TITLE_PATTERN =
  /\b(writer|^author|author$|journalist|editor|copywriter|blogger|reporter|professor|lecturer|teacher|educator|student|phd candidate|back[\s-]?office|business analyst|financial analyst|operations analyst|pricing (manager|analyst|strategy|strategist|lead|specialist|director|consultant)|(director|head|vp|manager|lead) of pricing(?! (platform|engineering|systems|infrastructure|data))|price architecture|strategic accounts?|key accounts?|accounts? director|director,? (of )?(strategic |key |global |named |enterprise )?accounts|president,? (of )?(the )?(americas|emea|apac|apj|north america|latam|europe|asia|international|japan|uk|india)|(americas|emea|apac|north america|latam) president|partner (manager|marketing|alliances?|ecosystem|development)|alliances? (manager|director|lead)|solutions? consultant|client (director|partner|executive|manager|services|success)|customer success(?! (engineering|engineer|platform))|field (engineering|engineer|cto)|director,? (of )?field|head of programming|events? (manager|director|lead)|community (manager|lead)|developer (advocate|relations)|devrel|evangelist|product marketing|procurement|purchasing|legal counsel|attorney|lawyer|paralegal|office manager|receptionist)\b/i;

// AI/data/engineering LEADER titles (Head/VP/Director/Chief of AI, data,
// ML, engineering, architecture; CTO/CIO/CDO/CAIO). A new leader joining a
// company is a buying-timing trigger (signal), unlike an individual
// contributor's job change. A role with a non-technical function word
// (sales, partner, finance, ...) is a leader only in the tight form, where
// the tech word directly follows the level ("VP Engineering & Operations",
// not "VP Sales, Data Platform" or "Director of Sales Engineering").
export const QUALITY_LEADER_TITLE_PATTERN =
  /\b((head|vp|svp|evp|avp|vice president|director|chief)\b[^|]{0,40}\b(ai|artificial intelligence|genai|generative ai|agentic|ml|machine learning|data|analytics|engineering|architecture|platform|infrastructure|technology|software|r&d|research)|cto|cio|cdo|caio|chief (technology|technical|information|data|digital|ai|artificial intelligence|architecture|science|scientific) officer|chief architect)\b/i;
export const QUALITY_TIGHT_LEADER_TITLE_PATTERN =
  /\b((head|vp|svp|evp|avp|vice president|director|chief),?\s+(of\s+|for\s+)?(the\s+)?(global\s+|group\s+|enterprise\s+)?(ai|artificial intelligence|genai|generative ai|agentic|ml|machine learning|data|analytics|engineering|architecture|platform|infrastructure|technology|software|r&d|research)|cto|caio|chief (technology|technical|ai|artificial intelligence|architecture|science|scientific) officer|chief architect)\b/i;
export const QUALITY_NON_TECH_FUNCTION_PATTERN =
  /\b(sales|selling|account|accounts|marketing|revenue|partner|partners|partnerships?|alliances?|business development|customer|customers|client|clients|finance|financial|investments?|investor|people|hr|human resources|talent|diversity|inclusion|operations|procurement|legal|communications|brand|growth|go[- ]to[- ]market|gtm|commercial|channel)\b/i;
// A bare "CIO" / "CDO" at an investment firm is a Chief Investment Officer:
// the judge decides instead of a rule signal.
export const QUALITY_BARE_CIO_CDO_PATTERN = /\b(cio|cdo)\b/i;
export const QUALITY_INVESTMENT_COMPANY_PATTERN =
  /\b(capital|fund|funds|investments?|asset management|wealth|ventures|holdings|equity|advisors|partners|securities|family office)\b/i;
// The c-suite subset: strength 3 instead of 2.
export const QUALITY_C_LEVEL_TITLE_PATTERN =
  /\b(cto|cio|cdo|caio|chief (technology|technical|information|data|digital|ai|artificial intelligence|architecture|science|scientific) officer|chief architect)\b/i;

// Big platform vendors and partners of the competitors: their staff post
// product marketing, event recaps, alliances and hires. Noise, unless a
// technical leader there posts something that is not marketing (the judge
// decides).
export const QUALITY_VENDOR_COMPANIES: readonly string[] = [
  "ibm",
  "intel",
  "intel corporation",
  "sap",
  "clickhouse",
  "snowflake",
  "databricks",
  "oracle",
  "salesforce",
  "microsoft",
  "google",
  "google cloud",
  "amazon web services",
  "aws",
  "amazon web services aws",
  "nvidia",
  "mongodb",
  "elastic",
  "redis",
  "confluent",
  "cloudera",
  "teradata",
  "dell technologies",
  "hpe",
  "hewlett packard enterprise",
  "cisco",
  "vmware",
  "accenture",
  "deloitte",
  "capgemini",
  "infosys",
  "tata consultancy services",
  "wipro",
  "cognizant",
];

// Competing AI-memory / context-layer vendors: never HydraDB prospects.
export const QUALITY_MEMORY_VENDOR_COMPANIES: readonly string[] = [
  "cognee",
  "topoteretes",
  "mem0",
  "mem0ai",
  "zep",
  "zep ai",
  "getzep",
  "letta",
  "supermemory",
  "graphlit",
  "memgpt",
  "memobase",
];

// Product marketing, events and partner announcements (vendor rule).
export const QUALITY_VENDOR_POST_PATTERN =
  /\b(join us|register (now|here|today)|sign up|webinar|booth|book a demo|free trial|now available|announcing|we'?re (excited|thrilled|proud) to (announce|launch|partner|introduce|welcome)|partnership|partnered with|alliance|customer story|case study|event recap|recap|what a (week|day|event)|thanks to everyone who|meet us at|see you at|welcome .{0,40} to the team|please welcome|we'?re hiring|introducing|gpu|db2|keynote|summit|conference)\b/i;

// Influencers and creators: a book launch, a newsletter push (post), or a
// creator headline (only for a non-leader's non-work post: many real AI
// leaders are also "Top Voices").
export const QUALITY_INFLUENCER_POST_PATTERN =
  /\b(my (new |latest |first )?book|book launch|pre[- ]?order|bestsell(er|ing)|best[- ]selling|available on amazon|my newsletter|subscribe to my|new episode of my podcast)\b/i;
export const QUALITY_INFLUENCER_HEADLINE_PATTERN =
  /\b(linkedin top voice|top voice|bestselling author|best-selling author|tedx speaker|podcast host|content creator|influencer|ghostwriter|\d+k\+? followers)\b/i;
