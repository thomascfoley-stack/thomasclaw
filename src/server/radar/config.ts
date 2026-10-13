import type {
  CeoLeadStatus,
  DigSkipReason,
  ExcludedReason,
  IcpBuyerLevel,
  RadarWindow,
  ReactionType,
  RepEventType,
  RepStatus,
  ScanDay,
  SignalKind,
  Tier,
  TrackedRole,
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
export const RADAR_ROSTER = {
  profileScraperMode: "Short ($4 per 1k)",
  companyBatchMode: "all_at_once",
  runTimeoutSecs: 3600,
  queries: {
    // Sales, Business Development
    roster_sales: { functionIds: ["25", "4"], maxItems: 600 },
    // CXO, Owner/Partner
    roster_leaders: { seniorityLevelIds: ["310", "320"], maxItems: 150 },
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
      maxItems: 200,
    },
    // Account management / customer success (function 26 in FINDINGS) by
    // title, so roster coverage matches the account_manager role rule.
    roster_account_mgmt: {
      jobTitles: [
        "Account Manager",
        "Technical Account Manager",
        "Customer Success Manager",
      ],
      maxItems: 150,
    },
  },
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

export const RADAR_WINDOW_HOURS: Record<RadarWindow, number | null> = {
  "24h": 24,
  "7d": 168,
  "30d": 720,
  all: null,
};

export const RADAR_WINDOW_LABELS: Record<
  RadarWindow,
  { button: string; label: string; lead: string }
> = {
  "24h": {
    button: "24 hours",
    label: "last 24 hours",
    lead: "In the last 24 hours",
  },
  "7d": { button: "7 days", label: "last 7 days", lead: "In the last 7 days" },
  "30d": {
    button: "30 days",
    label: "last 30 days",
    lead: "In the last 30 days",
  },
  all: { button: "All time", label: "all time", lead: "Across all scans" },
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
};

export const CEO_LEAD_STATUS_LABELS: Record<CeoLeadStatus, string> = {
  queued: "Queued",
  digging: "Digging",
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
