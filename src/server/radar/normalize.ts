import "server-only";

// Apify item -> normalized shape (docs/competitor-radar.md section 4.1).
// Untrusted JSON comes in as JsonValue and is parsed with the WP0 zod schemas.
// Failure reasons: "invalid_item" | "no_external_id" | "no_post_url" |
// "no_author" | "no_linkedin_url".
import { RADAR_TEXT_MAX } from "./config";
import { companyRefFromPosition } from "./companies";
import {
  canonicalCompanyUrl,
  canonicalProfileUrl,
  clampText,
  companySlugFromUrl,
  isSafeLinkedinSlug,
  isValidExternalId,
  normalizeProfileUrl,
  parseApifyDate,
  parseReactionTarget,
  parseReactionType,
  profileSlugFromUrl,
  safeLinkedinUrl,
  stripQuery,
} from "./linkedin";
import {
  apifyCommentItemSchema,
  apifyEmployeeItemSchema,
  apifyProfileItemSchema,
  apifyReactionItemSchema,
  type ActivityPurpose,
  type ApifyCommentItem,
  type ApifyProfileItem,
  type ApifyReactionItem,
  type AuthorRef,
  type CompanyRef,
  type JsonValue,
  type NormalizeResult,
  type NormalizedActivity,
  type NormalizedProfile,
  type NormalizedRosterMember,
} from "./types";

type JsonObject = Record<string, JsonValue>;
type ActivityItem = ApifyReactionItem | ApifyCommentItem;
type ApifyAuthor = NonNullable<NonNullable<ActivityItem["post"]>["author"]>;
type ProfilePosition = NonNullable<ApifyProfileItem["currentPosition"]>[number];

const PROFILE_ID = /^[A-Za-z0-9_-]{1,100}$/;
const NAME_MAX = 200;
const TITLE_MAX = 300;
const LOCATION_MAX = 200;

function fail<T>(reason: string): NormalizeResult<T> {
  return { ok: false, reason };
}

function isJsonObject(v: JsonValue): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function profileIdOrNull(id: string | null | undefined): string | null {
  return typeof id === "string" && PROFILE_ID.test(id) ? id : null;
}

// The item id is checked before the schema so a missing or malformed id is
// reported as "no_external_id" rather than "invalid_item".
function withExternalId(
  raw: JsonValue,
): NormalizeResult<{ item: JsonObject; externalId: string }> {
  if (!isJsonObject(raw)) return fail("invalid_item");
  const id = raw.id;
  const externalId =
    typeof id === "string"
      ? id.trim()
      : typeof id === "number" && Number.isSafeInteger(id)
        ? String(id)
        : null;
  if (!externalId || !isValidExternalId(externalId)) {
    return fail("no_external_id");
  }
  return { ok: true, value: { item: { ...raw, id: externalId }, externalId } };
}

function joinName(
  first: string | null | undefined,
  last: string | null | undefined,
): string | null {
  return clampText(
    [first, last].filter((s): s is string => !!s && !!s.trim()).join(" "),
    NAME_MAX,
  );
}

function normalizeAuthor(
  author: ApifyAuthor | null | undefined,
): AuthorRef | null {
  if (!author) return null;

  // Only post.author.type "profile" is a PERSON (docs 4.2, D7). A company
  // page, or any other or missing type that names a company page, is a page
  // author: stored, then excluded as company_page_post, so it never counts
  // toward a tier, a CEO lead or an alert. Any other author (showcase page,
  // group, unknown) is dropped as no_author.
  if (author.type !== "profile") {
    const slug =
      author.universalName && isSafeLinkedinSlug(author.universalName)
        ? author.universalName
        : companySlugFromUrl(author.linkedinUrl);
    if (author.type !== "company" && !slug) return null;
    const numeric = slug != null && /^\d{1,20}$/.test(slug);
    const company: CompanyRef = {
      name: clampText(author.name, NAME_MAX),
      universalName: slug && !numeric ? slug : null,
      linkedinCompanyId: slug && numeric ? slug : null,
      linkedinUrl: slug ? canonicalCompanyUrl(slug) : null,
    };
    if (!company.name && !slug) return null;
    return { type: "company", company };
  }

  const linkedinProfileId =
    profileIdOrNull(author.id) ?? profileIdOrNull(author.profileId);
  const rawPublic = author.publicIdentifier?.trim() ?? "";
  const publicIdentifier = isSafeLinkedinSlug(rawPublic) ? rawPublic : null;
  const personKey = linkedinProfileId
    ? `id:${linkedinProfileId}`
    : publicIdentifier
      ? `pub:${publicIdentifier}`
      : null;
  if (!personKey) return null;

  const website =
    typeof author.website === "string" && author.website.trim()
      ? author.website.trim().slice(0, 500)
      : null;

  return {
    type: "person",
    personKey,
    linkedinProfileId,
    publicIdentifier,
    name: clampText(author.name, NAME_MAX),
    headline: clampText(author.info, RADAR_TEXT_MAX),
    linkedinUrl: publicIdentifier
      ? canonicalProfileUrl(publicIdentifier)
      : normalizeProfileUrl(author.linkedinUrl),
    website,
  };
}

function normalizeActivityCommon(
  kind: "reaction" | "comment",
  item: ActivityItem,
  externalId: string,
): NormalizeResult<
  Omit<NormalizedActivity, "reactionType" | "reactionTarget" | "commentText">
> {
  const post = item.post ?? null;
  const itemUrl = safeLinkedinUrl(item.linkedinUrl);
  const postUrl =
    safeLinkedinUrl(post?.linkedinUrl) ??
    safeLinkedinUrl(post?.shareLinkedinUrl) ??
    itemUrl;
  if (!postUrl) return fail("no_post_url");

  const author = normalizeAuthor(post?.author);
  if (!author) return fail("no_author");

  const rawPostId = item.postId ?? post?.id ?? null;
  const postId = rawPostId && isValidExternalId(rawPostId) ? rawPostId : null;

  return {
    ok: true,
    value: {
      kind,
      externalId,
      queryProfile:
        typeof item.query?.profile === "string" && item.query.profile
          ? item.query.profile
          : null,
      actorId: profileIdOrNull(item.actor?.id),
      actorVanityUrl: normalizeProfileUrl(
        stripQuery(safeLinkedinUrl(item.actor?.linkedinUrl)),
      ),
      postId,
      postUrl,
      actionUrl: itemUrl ?? postUrl,
      postText: clampText(post?.content, RADAR_TEXT_MAX),
      postedAt: parseApifyDate(post?.postedAt?.date, post?.postedAt?.timestamp),
      actedAt: parseApifyDate(item.createdAt, item.createdAtTimestamp),
      author,
    },
  };
}

export function normalizeReactionItem(
  raw: JsonValue,
): NormalizeResult<NormalizedActivity> {
  const pre = withExternalId(raw);
  if (!pre.ok) return pre;
  const parsed = apifyReactionItemSchema.safeParse(pre.value.item);
  if (!parsed.success) return fail("invalid_item");
  const common = normalizeActivityCommon(
    "reaction",
    parsed.data,
    pre.value.externalId,
  );
  if (!common.ok) return common;
  return {
    ok: true,
    value: {
      ...common.value,
      reactionType: parseReactionType(parsed.data.action),
      reactionTarget: parseReactionTarget(parsed.data.action),
      commentText: null,
    },
  };
}

export function normalizeCommentItem(
  raw: JsonValue,
): NormalizeResult<NormalizedActivity> {
  const pre = withExternalId(raw);
  if (!pre.ok) return pre;
  const parsed = apifyCommentItemSchema.safeParse(pre.value.item);
  if (!parsed.success) return fail("invalid_item");
  const common = normalizeActivityCommon(
    "comment",
    parsed.data,
    pre.value.externalId,
  );
  if (!common.ok) return common;
  return {
    ok: true,
    value: {
      ...common.value,
      reactionType: null,
      reactionTarget: null,
      commentText: clampText(parsed.data.commentary, RADAR_TEXT_MAX),
    },
  };
}

export function normalizeActivityItem(
  purpose: ActivityPurpose,
  raw: JsonValue,
): NormalizeResult<NormalizedActivity> {
  return purpose === "reactions"
    ? normalizeReactionItem(raw)
    : normalizeCommentItem(raw);
}

// Employees actor (Short mode). linkedinUrl is URN-style and is kept as
// returned (query stripped): it is what we send back in profiles[].
export function normalizeRosterItem(
  raw: JsonValue,
): NormalizeResult<NormalizedRosterMember> {
  const parsed = apifyEmployeeItemSchema.safeParse(raw);
  if (!parsed.success) return fail("invalid_item");
  const item = parsed.data;

  const linkedinUrl = stripQuery(safeLinkedinUrl(item.linkedinUrl));
  const slug = profileSlugFromUrl(linkedinUrl);
  if (!linkedinUrl || !slug) return fail("no_linkedin_url");

  const positions = (item.currentPositions ?? [])
    .filter((p) => p.current !== false)
    .map((p) => ({
      title: clampText(p.title, TITLE_MAX),
      company: companyRefFromPosition({
        companyName: p.companyName ?? null,
        companyId: p.companyId ?? null,
        companyLinkedinUrl: p.companyLinkedinUrl ?? null,
      }),
    }));

  return {
    ok: true,
    value: {
      linkedinUrl,
      linkedinProfileId: profileIdOrNull(item.id),
      name: joinName(item.firstName, item.lastName) ?? slug,
      location: clampText(item.location?.linkedinText, LOCATION_MAX),
      positions,
    },
  };
}

// An experience entry is current when it has no end date, or LinkedIn's
// "Present" marker.
function hasEnded(endDate: ProfilePosition["endDate"]): boolean {
  if (endDate == null) return false;
  const text = typeof endDate === "string" ? endDate : endDate.text;
  if (typeof text !== "string" || !text.trim()) return false;
  return !/^present$/i.test(text.trim());
}

function toPosition(p: ProfilePosition): {
  title: string | null;
  company: CompanyRef;
} {
  return {
    title: clampText(p.position, TITLE_MAX),
    company: companyRefFromPosition({
      companyName: p.companyName ?? null,
      companyId: p.companyId ?? null,
      companyLinkedinUrl: p.companyLinkedinUrl ?? null,
      companyUniversalName: p.companyUniversalName ?? null,
    }),
  };
}

// Ended experience entries kept per profile (ex-colleague rule).
const PAST_POSITIONS_MAX = 30;

const ORIGINAL_QUERY_KEYS = ["url", "query", "profile", "publicIdentifier"];

function originalQueryText(
  q: ApifyProfileItem["originalQuery"],
): string | null {
  if (q == null) return null;
  if (typeof q === "string") return q.trim() || null;
  for (const key of ORIGINAL_QUERY_KEYS) {
    const v = q[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  const first = Object.values(q).find((v) => v.trim() !== "");
  return first?.trim() ?? null;
}

// Profile scraper (enrichment and rep re-checks).
export function normalizeProfileItem(
  raw: JsonValue,
): NormalizeResult<NormalizedProfile> {
  const parsed = apifyProfileItemSchema.safeParse(raw);
  if (!parsed.success) return fail("invalid_item");
  const item = parsed.data;

  const linkedinUrl = stripQuery(safeLinkedinUrl(item.linkedinUrl));
  const rawPublic = item.publicIdentifier?.trim() ?? "";
  const publicIdentifier = isSafeLinkedinSlug(rawPublic) ? rawPublic : null;
  const linkedinProfileId = profileIdOrNull(item.id);
  const originalQuery = originalQueryText(item.originalQuery);
  if (
    !linkedinUrl &&
    !publicIdentifier &&
    !linkedinProfileId &&
    !originalQuery
  ) {
    return fail("no_linkedin_url");
  }

  const current = item.currentPosition ?? [];
  const source =
    current.length > 0
      ? current
      : (item.experience ?? []).filter((e) => !hasEnded(e.endDate));
  const past = (item.experience ?? []).filter((e) => hasEnded(e.endDate));

  return {
    ok: true,
    value: {
      linkedinProfileId,
      pastPositions: past.slice(0, PAST_POSITIONS_MAX).map(toPosition),
      publicIdentifier,
      linkedinUrl,
      originalQuery,
      name: joinName(item.firstName, item.lastName),
      headline: clampText(item.headline, RADAR_TEXT_MAX),
      currentPositions: source.map(toPosition),
      location: clampText(item.location?.linkedinText, LOCATION_MAX),
      website: profileWebsite(item),
    },
  };
}

const WEBSITE_MAX = 500;

// item.website, else the first profileActions[].url that is an http(s) URL
// outside linkedin.com. Only its host is used (persona TECH_CONTEXT check).
function profileWebsite(item: ApifyProfileItem): string | null {
  const candidates = [
    item.website,
    ...(item.profileActions ?? []).map((a) => a.url),
  ];
  for (const c of candidates) {
    if (typeof c !== "string") continue;
    const raw = c.trim();
    if (!/^https?:\/\//i.test(raw)) continue;
    let host: string;
    try {
      host = new URL(raw).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (host === "linkedin.com" || host.endsWith(".linkedin.com")) continue;
    return raw.slice(0, WEBSITE_MAX);
  }
  return null;
}
