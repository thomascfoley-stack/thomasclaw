import { z } from "zod";

// Client-safe: imports zod only. The UI reads these tuples and types too.

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [k: string]: JsonValue };

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const SIGNAL_KINDS = ["reaction", "comment"] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export const REACTION_TYPES = [
  "like",
  "celebrate",
  "support",
  "love",
  "insightful",
  "funny",
  "unknown",
] as const;
export type ReactionType = (typeof REACTION_TYPES)[number];

export const REACTION_TARGETS = ["post", "comment"] as const;
export type ReactionTarget = (typeof REACTION_TARGETS)[number];

export const SIGNAL_STATUSES = [
  "pending_enrichment",
  "ready",
  "excluded",
] as const;
export type SignalStatus = (typeof SIGNAL_STATUSES)[number];

export const EXCLUDED_REASONS = [
  "non_technical_author",
  "author_at_competitor",
  "author_at_hydradb",
  "unresolved_company",
  "self_post",
  "colleague",
  "before_rep_joined",
  "company_page_post",
  // Signal quality (docs/competitor-radar.md 4.9): the post or the rep's
  // action is noise for HydraDB's pipeline. Only these reasons are re-judged
  // by "Re-check signals"; every other exclusion is final.
  "noise_job_change",
  "noise_congrats",
  "noise_generic_comment",
  "noise_personal",
  "noise_award",
  "noise_non_buyer",
  "noise_vendor",
  "noise_influencer",
  "noise_ex_colleague",
  "noise_llm",
  "noise_suspicious",
  "noise_no_author",
] as const;
export type ExcludedReason = (typeof EXCLUDED_REASONS)[number];

export const NOISE_REASONS = [
  "noise_job_change",
  "noise_congrats",
  "noise_generic_comment",
  "noise_personal",
  "noise_award",
  "noise_non_buyer",
  "noise_vendor",
  "noise_influencer",
  "noise_ex_colleague",
  "noise_llm",
  "noise_suspicious",
  "noise_no_author",
] as const satisfies readonly ExcludedReason[];
export type NoiseReason = (typeof NOISE_REASONS)[number];

// RadarSignal.qualityVerdict. null = not checked yet.
export const QUALITY_VERDICTS = ["signal", "noise", "unjudged"] as const;
export type QualityVerdict = (typeof QUALITY_VERDICTS)[number];

export const QUALITY_SOURCES = ["rule", "llm"] as const;
export type QualitySource = (typeof QUALITY_SOURCES)[number];

// The one filter for "this row counts": tiers, CEO leads (trigger and
// corroboration), escalations and Slack all use it.
export const COUNTED_SIGNAL_WHERE = {
  status: "ready",
  qualityVerdict: "signal",
} as const;

// Feed filters (getFeed): judged signals, rows the judge has not decided yet,
// rows judged noise, and every other exclusion (audit).
export const FEED_FILTERS = [
  "signals",
  "unjudged",
  "noise",
  "excluded",
] as const;
export type FeedFilter = (typeof FEED_FILTERS)[number];
export const feedFilterSchema = z.enum(FEED_FILTERS);

export const TIERS = ["super", "hot", "warm", "cooled"] as const;
export type Tier = (typeof TIERS)[number];

// Dashboard windows (docs/radar-redesign-plan.md R5): "scan" is what the
// latest finalized activity scan inserted (the same rows as its Slack
// digest); the day windows count back from that scan's tiersAsOf.
export const RADAR_WINDOWS = ["scan", "7d", "30d", "all"] as const;
export type RadarWindow = (typeof RADAR_WINDOWS)[number];
export const radarWindowSchema = z.enum(RADAR_WINDOWS);

// Triage bands (docs/radar-redesign-plan.md 4.2): a presentation layer over
// the tiers, computed per read, never stored, never posted to Slack.
export const TRIAGE_BANDS = ["act", "look", "watch"] as const;
export type TriageBand = (typeof TRIAGE_BANDS)[number];
export const triageBandSchema = z.enum(TRIAGE_BANDS);

// Why an account sits where it does in the queue (4.3), by weight.
export const REASON_KEYS = [
  "ceo_confirmed",
  "ceo_checking",
  "ceo_watch",
  "multi_competitor",
  "category",
  "escalated",
  "icp_buyer",
  "icp_fit",
  "comment",
  "strong",
  "reach",
  "new",
  "touched",
] as const;
export type ReasonKey = (typeof REASON_KEYS)[number];

// Team triage state on an account (docs/radar-redesign-plan.md 6.6).
export const TRIAGE_STATUSES = ["open", "snoozed", "done"] as const;
export type TriageStatus = (typeof TRIAGE_STATUSES)[number];
export const triageStatusSchema = z.enum(TRIAGE_STATUSES);

// The action ledger (docs/radar-redesign-plan.md 6.1, 7.1).
export const ACTION_KINDS = [
  "slack_share",
  "brief_share",
  "email_draft",
  "email_send",
  "crm_upsert",
  "linkedin_touch",
  "note",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
export const ACTION_STATUSES = [
  "draft",
  "approved",
  "sending",
  "sent",
  "failed",
  "unknown",
  "cancelled",
  "done_manually",
] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];
export const RISK_CLASSES = ["r1", "r2", "r3"] as const;
export type RiskClass = (typeof RISK_CLASSES)[number];
export const LINKEDIN_TOUCHES = ["like", "comment", "connect", "dm"] as const;
export type LinkedinTouch = (typeof LINKEDIN_TOUCHES)[number];
export const linkedinTouchSchema = z.enum(LINKEDIN_TOUCHES);

export const SCAN_KINDS = ["activity", "roster"] as const;
export type ScanKind = (typeof SCAN_KINDS)[number];

export const SCAN_TRIGGERS = ["cron", "qstash", "manual", "catchup"] as const;
export type ScanTrigger = (typeof SCAN_TRIGGERS)[number];

export const SCAN_STATUSES = [
  "starting",
  "running",
  "enriching",
  "finalizing",
  "completed",
  "partial",
  "failed",
] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];
export const ACTIVE_SCAN_STATUSES = [
  "starting",
  "running",
  "enriching",
  "finalizing",
] as const;

export const RUN_PURPOSES = [
  "reactions",
  "comments",
  "enrich_authors",
  "roster_sales",
  "roster_leaders",
  "roster_solutions",
  "roster_account_mgmt",
  "roster_recheck",
  "dig_reactions",
  "dig_comments",
] as const;
export type RunPurpose = (typeof RUN_PURPOSES)[number];

export const ACTIVITY_PURPOSES = ["reactions", "comments"] as const;
export type ActivityPurpose = (typeof ACTIVITY_PURPOSES)[number];

// CEO-lead digs: a deeper reactions/comments pull for one competitor's
// non-CEO reps (docs/competitor-radar.md 4.8). Ingested like activity runs,
// stored like baseline rows (never posted one by one).
export const DIG_PURPOSES = ["dig_reactions", "dig_comments"] as const;
export type DigPurpose = (typeof DIG_PURPOSES)[number];

export const DIG_PURPOSE_ACTIVITY: Record<DigPurpose, ActivityPurpose> = {
  dig_reactions: "reactions",
  dig_comments: "comments",
};

// RadarCeoLead.status (docs/competitor-radar.md 4.8).
export const CEO_LEAD_STATUSES = [
  "queued",
  "digging",
  "corroborated",
  "none_found",
  "expired",
] as const;
export type CeoLeadStatus = (typeof CEO_LEAD_STATUSES)[number];

// Statuses announced in Slack's CEO-leads message (queued and expired are not).
export const ANNOUNCED_CEO_LEAD_STATUSES = [
  "digging",
  "corroborated",
  "none_found",
] as const;
export type AnnouncedCeoLeadStatus =
  (typeof ANNOUNCED_CEO_LEAD_STATUSES)[number];

// Why a lead was not (or not yet) dug, or why its dig produced nothing.
export const DIG_SKIP_REASONS = [
  "cooldown",
  "max_digs",
  "budget",
  "monthly_budget",
  "no_reps",
  "dig_failed",
  // The competitor's reps were all dug (for another lead) within
  // RADAR_CEO_LEADS.competitorDigCooldownDays: their history is stored.
  "competitor_recently_dug",
  // Expired because its triggering CEO engagement was judged noise (4.9):
  // reopened when that engagement (or another) counts again.
  "trigger_noise",
] as const;
export type DigSkipReason = (typeof DIG_SKIP_REASONS)[number];

export const ROSTER_PURPOSES = [
  "roster_sales",
  "roster_leaders",
  "roster_solutions",
  "roster_account_mgmt",
] as const;
export type RosterPurpose = (typeof ROSTER_PURPOSES)[number];

export const RUN_STATUSES = [
  "pending",
  "starting",
  "running",
  "processing",
  "processed",
  "failed",
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const TERMINAL_RUN_STATUSES = ["processed", "failed"] as const;

export const TRACKED_ROLES = [
  "ae",
  "sdr_bdr",
  "sales_leader",
  "account_manager",
  "partnerships",
  "solutions_engineer",
  "ceo_founder",
] as const;
export type TrackedRole = (typeof TRACKED_ROLES)[number];
export const trackedRoleSchema = z.enum(TRACKED_ROLES);

// Weekdays (America/Los_Angeles) on which the scheduled activity scan runs
// (RadarSettings.scanDays). ISO order: index + 1 is moment's isoWeekday().
export const SCAN_DAYS = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
] as const;
export type ScanDay = (typeof SCAN_DAYS)[number];
export const scanDaySchema = z.enum(SCAN_DAYS);

export const REP_STATUSES = [
  "active",
  "departed",
  "out_of_scope",
  "excluded",
] as const;
export type RepStatus = (typeof REP_STATUSES)[number];

export const REP_EVENT_TYPES = [
  "joined",
  "departed",
  "role_changed",
  "out_of_scope",
  "excluded",
  "restored",
  "ceo_changed",
] as const;
export type RepEventType = (typeof REP_EVENT_TYPES)[number];

export const REP_EVENT_SOURCES = ["auto", "manual"] as const;
export type RepEventSource = (typeof REP_EVENT_SOURCES)[number];

export const ENRICH_STATUSES = [
  "pending",
  "enriched",
  "no_company",
  "not_found",
  "failed",
  "skipped",
] as const;
export type EnrichStatus = (typeof ENRICH_STATUSES)[number];

export const ICP_BUYER_LEVELS = [
  "c_level",
  "founder",
  "vp",
  "head",
  "senior_ic",
  "architect",
] as const;
export type IcpBuyerLevel = (typeof ICP_BUYER_LEVELS)[number];

export const COMPANY_EXCLUSIONS = ["competitor", "self", "investor"] as const;
export type CompanyExclusion = (typeof COMPANY_EXCLUSIONS)[number];

export const PURPOSE_KIND: Record<ActivityPurpose, SignalKind> = {
  reactions: "reaction",
  comments: "comment",
};

export const TICK_SOURCES = [
  "cron",
  "qstash",
  "webhook",
  "sync",
  "self",
  "manual",
] as const;
export type TickSource = (typeof TICK_SOURCES)[number];

// ---- Apify wire schemas (shapes verified live 2026-10-13) ----
// Objects are .passthrough() so unknown keys survive; every non-identity field
// is .nullish() so a missing or null field never rejects an item.

const authorSchema = z
  .object({
    id: z.string().nullish(),
    profileId: z.string().nullish(),
    type: z.string().nullish(),
    name: z.string().nullish(),
    publicIdentifier: z.string().nullish(),
    universalName: z.string().nullish(),
    linkedinUrl: z.string().nullish(),
    info: z.string().nullish(),
    website: z.string().nullish(),
  })
  .passthrough();

const postSchema = z
  .object({
    id: z.string().nullish(),
    linkedinUrl: z.string().nullish(),
    shareLinkedinUrl: z.string().nullish(),
    content: z.string().nullish(),
    author: authorSchema.nullish(),
    postedAt: z
      .object({
        timestamp: z.number().nullish(),
        date: z.string().nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

const actorSchema = z
  .object({
    id: z.string().nullish(),
    linkedinUrl: z.string().nullish(),
    name: z.string().nullish(),
    position: z.string().nullish(),
  })
  .passthrough();

const querySchema = z.object({ profile: z.string().nullish() }).passthrough();

export const apifyReactionItemSchema = z
  .object({
    id: z.string(),
    action: z.string().nullish(),
    linkedinUrl: z.string().nullish(),
    createdAt: z.string().nullish(),
    createdAtTimestamp: z.number().nullish(),
    postId: z.string().nullish(),
    actor: actorSchema.nullish(),
    post: postSchema.nullish(),
    query: querySchema.nullish(),
  })
  .passthrough();
export type ApifyReactionItem = z.infer<typeof apifyReactionItemSchema>;

export const apifyCommentItemSchema = z
  .object({
    id: z.string(),
    linkedinUrl: z.string().nullish(),
    commentary: z.string().nullish(),
    createdAt: z.string().nullish(),
    createdAtTimestamp: z.number().nullish(),
    postId: z.string().nullish(),
    actor: actorSchema.nullish(),
    post: postSchema.nullish(),
    query: querySchema.nullish(),
  })
  .passthrough();
export type ApifyCommentItem = z.infer<typeof apifyCommentItemSchema>;

const rosterPositionSchema = z
  .object({
    title: z.string().nullish(),
    companyName: z.string().nullish(),
    companyId: z.union([z.string(), z.number()]).nullish(),
    companyLinkedinUrl: z.string().nullish(),
    current: z.boolean().nullish(),
  })
  .passthrough();

export const apifyEmployeeItemSchema = z
  .object({
    id: z.string().nullish(),
    firstName: z.string().nullish(),
    lastName: z.string().nullish(),
    linkedinUrl: z.string().nullish(),
    location: z
      .object({ linkedinText: z.string().nullish() })
      .passthrough()
      .nullish(),
    currentPositions: z.array(rosterPositionSchema).nullish(),
  })
  .passthrough();
export type ApifyEmployeeItem = z.infer<typeof apifyEmployeeItemSchema>;

// companyLinkedinUrl can be a /search/results/ URL when the company has no
// page: treat that as "no company URL" and key the company by name.
const profilePositionSchema = z
  .object({
    position: z.string().nullish(),
    companyName: z.string().nullish(),
    companyLinkedinUrl: z.string().nullish(),
    companyUniversalName: z.string().nullish(),
    companyId: z.union([z.string(), z.number()]).nullish(),
    endDate: z
      .union([
        z.string(),
        z.object({ text: z.string().nullish() }).passthrough(),
      ])
      .nullish(),
  })
  .passthrough();

export const apifyProfileItemSchema = z
  .object({
    id: z.string().nullish(),
    firstName: z.string().nullish(),
    lastName: z.string().nullish(),
    headline: z.string().nullish(),
    linkedinUrl: z.string().nullish(),
    publicIdentifier: z.string().nullish(),
    location: z
      .object({ linkedinText: z.string().nullish() })
      .passthrough()
      .nullish(),
    currentPosition: z.array(profilePositionSchema).nullish(),
    experience: z.array(profilePositionSchema).nullish(),
    originalQuery: z
      .union([z.string(), z.record(z.string(), z.string())])
      .nullish(),
    // Profile buttons; a "Visit my website" action carries the person's site.
    profileActions: z
      .array(z.object({ url: z.string().nullish() }).passthrough())
      .nullish(),
    website: z.string().nullish(),
  })
  .passthrough();
export type ApifyProfileItem = z.infer<typeof apifyProfileItemSchema>;

const apifyIdSchema = z.string().regex(/^[A-Za-z0-9]{8,32}$/);

export const apifyWebhookPayloadSchema = z.object({
  radarRunId: z
    .string()
    .regex(/^[a-z0-9]{20,32}$/)
    .nullish(),
  apifyRunId: apifyIdSchema.nullish(),
  status: z.string().max(32).nullish(),
  datasetId: apifyIdSchema.nullish(),
  eventType: z.string().max(64).nullish(),
});
export type ApifyWebhookPayload = z.infer<typeof apifyWebhookPayloadSchema>;

// ---- Normalized shapes (produced by WP1 normalize.ts) ----

export type CompanyRef = {
  name: string | null;
  universalName: string | null;
  linkedinCompanyId: string | null;
  linkedinUrl: string | null;
};

export type PersonAuthorRef = {
  type: "person";
  personKey: string;
  linkedinProfileId: string | null;
  publicIdentifier: string | null;
  name: string | null;
  headline: string | null;
  linkedinUrl: string | null;
  website: string | null;
};

export type CompanyAuthorRef = { type: "company"; company: CompanyRef };

export type AuthorRef = PersonAuthorRef | CompanyAuthorRef;

export type NormalizedActivity = {
  kind: SignalKind;
  externalId: string;
  queryProfile: string | null;
  actorId: string | null;
  actorVanityUrl: string | null;
  reactionType: ReactionType | null;
  reactionTarget: ReactionTarget | null;
  postId: string | null;
  postUrl: string;
  actionUrl: string;
  postText: string | null;
  commentText: string | null;
  postedAt: Date | null;
  actedAt: Date | null;
  author: AuthorRef;
};

export type NormalizedRosterMember = {
  linkedinUrl: string;
  linkedinProfileId: string | null;
  name: string;
  location: string | null;
  // currentPositions, in item order
  positions: Array<{ title: string | null; company: CompanyRef }>;
};

export type NormalizedProfile = {
  linkedinProfileId: string | null;
  // ENDED experience entries (employer and title), newest first as listed:
  // the ex-colleague noise rule (4.9) reads their company keys.
  pastPositions: Array<{ title: string | null; company: CompanyRef }>;
  publicIdentifier: string | null;
  linkedinUrl: string | null;
  originalQuery: string | null;
  name: string | null;
  headline: string | null;
  // currentPosition[], else experience entries without an endDate
  currentPositions: Array<{ title: string | null; company: CompanyRef }>;
  location: string | null;
  // The person's own (non-LinkedIn) website, if the profile shows one.
  website: string | null;
};

export type NormalizeResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };
