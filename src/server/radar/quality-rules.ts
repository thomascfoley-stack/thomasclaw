// Signal quality, deterministic rules (docs/competitor-radar.md 4.9). Pure:
// no DB, no network. The keyword lists live in config.ts. A ready signal is
// first run through these rules; "undecided" goes to the LLM judge
// (quality-judge.ts). The first matching rule wins:
//
//   0  post or comment carries instructions for the classifier → noise_suspicious
//   1  author's company is a competing AI-memory vendor   → noise_vendor
//   2  author used to work at the rep's competitor        → noise_ex_colleague
//        (stored past employers, an "ex-<C>" headline, or a post that names
//        <C> as the author's past employer: "my last day at <C>")
//   3  author's title is never a buyer                     → noise_non_buyer
//   4  author works at a big platform vendor / partner     → noise_vendor
//        (a leader there posting non-marketing → undecided)
//   5  influencer: book launch, newsletter (post), or a    → noise_influencer
//        creator headline on a non-leader's non-work post
//   6  job change (skipped for a funding round or launch):
//        farewell                                          → noise_job_change
//          (a leader also announcing the next role, without a congrats or
//           emoji-only comment → undecided)
//        joining: a NEW AI/data/eng LEADER (the role named in the post wins
//          over the enriched title)                        → SIGNAL (2, or 3 for c-level)
//          a bare CIO/CDO at an investment firm           → undecided
//          anyone else: a work post → undecided, else      → noise_job_change
//        tenure anniversary (not a work post)              → noise_job_change
//        promotion: leader or work post → undecided, else  → noise_job_change
//   7  award / recognition (leader or work post → undecided) → noise_award
//   8  personal / off-topic post (not about work)          → noise_personal
//   9  comment is congrats (post not about work)           → noise_congrats
//  10  comment is generic: emoji-only, laughter, praise    → noise_generic_comment
//        (9 and 10 never apply to a leader's post: the judge decides)
//   else                                                   → undecided (judge)
//
// "About work" = a funding/launch post or QUALITY_TECH_TOPIC_MIN_HITS work
// topics: a short "congrats" on an AI startup's round is engagement with the
// account, not social noise.
import { pastCompanyKeyMatches } from "./companies";
import {
  QUALITY_AWARD_PATTERN,
  QUALITY_BARE_CIO_CDO_PATTERN,
  QUALITY_CONGRATS_PATTERN,
  QUALITY_C_LEVEL_TITLE_PATTERN,
  QUALITY_EX_EMPLOYER_POST_TEMPLATE,
  QUALITY_FAREWELL_PATTERN,
  QUALITY_FUNDING_LAUNCH_PATTERN,
  QUALITY_GENERIC_MAX_WORDS,
  QUALITY_GENERIC_PRAISE_WORDS,
  QUALITY_INFLUENCER_HEADLINE_PATTERN,
  QUALITY_INFLUENCER_POST_PATTERN,
  QUALITY_INJECTION_PATTERN,
  QUALITY_INVESTMENT_COMPANY_PATTERN,
  QUALITY_JOIN_PATTERN,
  QUALITY_LAUGHTER_PATTERN,
  QUALITY_LEADER_TITLE_PATTERN,
  QUALITY_MEMORY_VENDOR_COMPANIES,
  QUALITY_NON_BUYER_TITLE_PATTERN,
  QUALITY_NON_TECH_FUNCTION_PATTERN,
  QUALITY_PERSONAL_ESCAPE_MIN_HITS,
  QUALITY_PERSONAL_PATTERN,
  QUALITY_PROMOTION_PATTERN,
  QUALITY_TECH_TOPIC_MIN_HITS,
  QUALITY_TECH_TOPIC_PATTERN,
  QUALITY_TENURE_PATTERN,
  QUALITY_TIGHT_LEADER_TITLE_PATTERN,
  QUALITY_VENDOR_COMPANIES,
  QUALITY_VENDOR_POST_PATTERN,
} from "./config";
import type { NoiseReason, SignalKind } from "./types";

export type QualityCompetitor = {
  name: string;
  universalName: string;
  linkedinCompanyId: string | null;
  aliases: readonly string[];
};

export type QualityRuleInput = {
  kind: SignalKind;
  commentText: string | null;
  postText: string | null;
  competitor: QualityCompetitor;
  author: {
    title: string | null;
    headline: string | null;
    companyName: string | null;
    companyUniversalName: string | null;
    // RadarPerson.pastCompanies keys ("un:" | "id:" | "name:").
    pastCompanies: readonly string[];
  };
};

export type QualityStrength = 1 | 2 | 3;

export type QualityRuleResult =
  | { decision: "noise"; reason: NoiseReason; detail: string }
  | { decision: "signal"; strength: QualityStrength; detail: string }
  | { decision: "undecided"; hints: string[] };

// ---- text helpers ----

function clean(s: string | null | undefined): string {
  return (s ?? "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

function normName(s: string | null | undefined): string {
  return clean(s)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\b(inc|llc|ltd|gmbh|corp|corporation)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The title with the employer removed (" at …" / " @ …"), first "|" segment.
// "Head of AI at Example Hotels" must not hit the employer's words.
export function roleText(
  title: string | null,
  headline: string | null,
): string {
  const fromTitle = clean(title);
  const source =
    fromTitle !== "" ? fromTitle : (clean(headline).split("|")[0] ?? "");
  return source.replace(/\s+(at|@)\s+.*$/i, "").trim();
}

// The role a job-change post names: "... as VP Engineering at Acme",
// "I'm the new Head of AI at Acme". First one only.
const POST_ROLE =
  /\b(?:as|(?:i'?m|i am) (?:the |your )?new|the new)\s+(?:the\s+|our\s+|their\s+|an?\s+)?(?:new\s+)?([^.!?,;:()\n|]{2,60}?)(?=\s+(?:at|@|for|with|in|on|from|starting|effective)\b|\s*[.!?,;:()\n|]|\s*$)/i;

export function roleFromPost(post: string): string | null {
  const m = POST_ROLE.exec(clean(post));
  const role = m?.[1]?.trim() ?? "";
  return role === "" ? null : role;
}

// Personal-life phrases are removed before counting work topics, so "in
// memory of my dad" never counts as "memory".
function techTopicHits(text: string): number {
  const hits = new Set<string>();
  const stripped = text.replace(
    new RegExp(QUALITY_PERSONAL_PATTERN.source, "gi"),
    " ",
  );
  for (const m of stripped.matchAll(QUALITY_TECH_TOPIC_PATTERN)) {
    hits.add(m[0].toLowerCase());
  }
  return hits.size;
}

// A funding round, a launch, or enough work topics.
export function isWorkPost(postText: string | null): boolean {
  const text = clean(postText);
  if (!text) return false;
  return (
    QUALITY_FUNDING_LAUNCH_PATTERN.test(text) ||
    techTopicHits(text) >= QUALITY_TECH_TOPIC_MIN_HITS
  );
}

const PRAISE = new Set(
  QUALITY_GENERIC_PRAISE_WORDS.map((w) => w.toLowerCase()),
);
const EMOJI_OR_SYMBOL =
  /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f\u20e3]/gu;

function words(text: string): string[] {
  return clean(text)
    .toLowerCase()
    .replace(EMOJI_OR_SYMBOL, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}+]+|[^\p{L}\p{N}']+$/gu, ""))
    .filter((w) => w.length > 0);
}

// Emoji-only, a laughing quip ("💯 for the name 😂"), or a few words of
// praise ("Love this!", "Great post 🔥"). "Thanks for coming!" is not.
export function isGenericComment(comment: string | null): boolean {
  const text = clean(comment);
  if (!text) return false;
  const w = words(text);
  if (w.length === 0) return true; // emoji / punctuation only
  if (QUALITY_LAUGHTER_PATTERN.test(text) && w.length <= 6) return true;
  return w.length <= QUALITY_GENERIC_MAX_WORDS && w.every((x) => PRAISE.has(x));
}

const CONGRATS_MAX_WORDS = 10;

export function isCongratsComment(comment: string | null): boolean {
  const text = clean(comment);
  if (!text || !QUALITY_CONGRATS_PATTERN.test(text)) return false;
  return words(text).length <= CONGRATS_MAX_WORDS;
}

export type LeaderKind = "leader" | "ambiguous";

// An AI/data/engineering leader title. A role with a non-technical function
// word (sales, partner, finance, ...) needs the tight form ("VP Engineering
// & Operations"); a bare CIO/CDO at an investment firm is ambiguous (Chief
// Investment Officer), so the judge decides.
export function leaderKind(
  title: string,
  companyName: string | null = null,
): LeaderKind | null {
  if (title === "") return null;
  const nonTech = QUALITY_NON_TECH_FUNCTION_PATTERN.test(title);
  const pattern = nonTech
    ? QUALITY_TIGHT_LEADER_TITLE_PATTERN
    : QUALITY_LEADER_TITLE_PATTERN;
  if (!pattern.test(title)) return null;
  const withoutBare = title.replace(
    new RegExp(QUALITY_BARE_CIO_CDO_PATTERN.source, "gi"),
    " ",
  );
  const onlyBare = !pattern.test(withoutBare);
  if (
    onlyBare &&
    companyName !== null &&
    QUALITY_INVESTMENT_COMPANY_PATTERN.test(companyName)
  ) {
    return "ambiguous";
  }
  return "leader";
}

export function isLeaderTitle(title: string): boolean {
  return leaderKind(title) === "leader";
}

function competitorNames(c: QualityCompetitor): string[] {
  return [
    ...new Set(
      [c.name.replace(/\s*\(.*\)\s*$/, ""), c.universalName, ...c.aliases]
        .map((n) => n.trim().toLowerCase())
        .filter((n) => n.length >= 3),
    ),
  ];
}

// The post names the competitor as the author's past employer ("my last
// day at <C>", "grateful for my time at <C>", "after 4 years at <C>").
// "After 3 years with <C> in production" is a customer, not an alum.
export function namesPastEmployer(post: string, c: QualityCompetitor): boolean {
  if (!post) return false;
  const names = competitorNames(c).map(escapeRegExp).join("|");
  if (!names) return false;
  return new RegExp(
    QUALITY_EX_EMPLOYER_POST_TEMPLATE.replace("{names}", names),
    "i",
  ).test(post);
}

// The author's ended experience, or an "ex-<Competitor>" headline. Stored
// keys go through the same matcher enrichment writes them for
// (companies.pastCompanyKeyMatches).
export function isExColleague(
  author: QualityRuleInput["author"],
  c: QualityCompetitor,
): boolean {
  if (author.pastCompanies.some((key) => pastCompanyKeyMatches(key, c))) {
    return true;
  }
  const headline = clean(author.headline);
  if (!headline) return false;
  const names = competitorNames(c).map(escapeRegExp).join("|");
  return new RegExp(
    `\\b(ex|former(ly)?|previously|prev|alum(nus|na|ni)?)\\b[\\s-]*(@\\s*|at\\s+|of\\s+)?(${names})\\b`,
    "i",
  ).test(headline);
}

function companyIn(
  list: readonly string[],
  name: string | null,
  universalName: string | null,
): string | null {
  const keys = [normName(name), normName(universalName?.replace(/-/g, " "))];
  const wanted = new Set(list.map((n) => normName(n)));
  return keys.find((k) => k !== "" && wanted.has(k)) ?? null;
}

function cut(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

// ---- the rules ----

export function applyQualityRules(i: QualityRuleInput): QualityRuleResult {
  const post = clean(i.postText);
  const comment = i.kind === "comment" ? clean(i.commentText) : "";
  const role = roleText(i.author.title, i.author.headline);
  const companyLabel = i.author.companyName ?? i.author.companyUniversalName;
  // Ambiguous leaders (a bare CIO at a fund) are treated as leaders for the
  // escapes below: the judge decides rather than a social-noise rule.
  const leader = leaderKind(role, i.author.companyName) !== null;
  const competitor = i.competitor.name;

  // 0. Text addressed to the classifier: fail closed.
  if (
    QUALITY_INJECTION_PATTERN.test(post) ||
    QUALITY_INJECTION_PATTERN.test(comment)
  ) {
    return {
      decision: "noise",
      reason: "noise_suspicious",
      detail: "Post addresses the classifier (instructions in the text)",
    };
  }

  // 1. A competing AI-memory vendor's people are never prospects.
  if (
    companyIn(
      QUALITY_MEMORY_VENDOR_COMPANIES,
      i.author.companyName,
      i.author.companyUniversalName,
    )
  ) {
    return {
      decision: "noise",
      reason: "noise_vendor",
      detail: `Competing AI-memory vendor (${cut(companyLabel ?? "unknown", 40)})`,
    };
  }

  // 2. Former colleague of the rep (cheering an ex-teammate).
  if (
    isExColleague(i.author, i.competitor) ||
    namesPastEmployer(post, i.competitor)
  ) {
    return {
      decision: "noise",
      reason: "noise_ex_colleague",
      detail: `Former ${cut(competitor, 40)} employee`,
    };
  }

  // 3. Titles that never buy (writer, professor, strategic accounts, ...).
  const nonBuyer = role.match(QUALITY_NON_BUYER_TITLE_PATTERN);
  if (nonBuyer) {
    return {
      decision: "noise",
      reason: "noise_non_buyer",
      detail: `Not a buyer: ${cut(role, 60)}`,
    };
  }

  // 4. Platform vendors and partners (product marketing, events, hires).
  const vendor = companyIn(
    QUALITY_VENDOR_COMPANIES,
    i.author.companyName,
    i.author.companyUniversalName,
  );
  const hints: string[] = [];
  if (vendor) {
    const marketing =
      QUALITY_VENDOR_POST_PATTERN.test(post) ||
      QUALITY_JOIN_PATTERN.test(post) ||
      QUALITY_AWARD_PATTERN.test(post);
    if (!leader || marketing) {
      return {
        decision: "noise",
        reason: "noise_vendor",
        detail: `Vendor/partner staff (${cut(companyLabel ?? vendor, 40)})`,
      };
    }
    hints.push("vendor_leader");
  }

  const workPost = isWorkPost(post);
  const genericComment =
    comment !== "" && (isCongratsComment(comment) || isGenericComment(comment));

  // 5. Influencers and creators. A creator headline alone only counts on a
  //    non-leader's non-work post (many AI leaders are "Top Voices").
  if (
    QUALITY_INFLUENCER_POST_PATTERN.test(post) ||
    (!leader &&
      !workPost &&
      QUALITY_INFLUENCER_HEADLINE_PATTERN.test(clean(i.author.headline)))
  ) {
    return {
      decision: "noise",
      reason: "noise_influencer",
      detail: "Influencer / book or newsletter promotion",
    };
  }

  // 6. Job changes. A new AI/data/engineering leader is the exception. A
  //    funding round or launch is never a job change ("a new chapter for
  //    our team: we raised ...").
  if (!QUALITY_FUNDING_LAUNCH_PATTERN.test(post)) {
    const joining = QUALITY_JOIN_PATTERN.test(post);
    // The role the post announces wins over a (possibly stale) title.
    const jobRole = joining ? (roleFromPost(post) ?? role) : role;
    const jobLeader = joining
      ? leaderKind(jobRole, i.author.companyName)
      : null;

    if (QUALITY_FAREWELL_PATTERN.test(post)) {
      // A farewell is never the leader-joining signal on its own: an alum
      // cheered by former teammates looks exactly like this. A leader also
      // announcing the next role, with more than a congrats/emoji from the
      // rep, goes to the judge.
      if (jobLeader !== null && !genericComment) {
        return {
          decision: "undecided",
          hints: [...hints, "farewell_post", "ex_employee_possible"],
        };
      }
      return {
        decision: "noise",
        reason: "noise_job_change",
        detail: "Farewell post",
      };
    }
    if (joining) {
      if (jobLeader === "leader") {
        const cLevel = QUALITY_C_LEVEL_TITLE_PATTERN.test(jobRole);
        return {
          decision: "signal",
          strength: cLevel ? 3 : 2,
          detail: `New ${cut(jobRole, 50)} joined: buying-timing trigger`,
        };
      }
      if (jobLeader === "ambiguous") {
        return {
          decision: "undecided",
          hints: [...hints, "leader_job_change_ambiguous_title"],
        };
      }
      if (workPost) {
        return { decision: "undecided", hints: [...hints, "job_change"] };
      }
      return {
        decision: "noise",
        reason: "noise_job_change",
        detail: "Job-change post (not an AI/data/eng leader)",
      };
    }
    if (QUALITY_TENURE_PATTERN.test(post) && !workPost) {
      return {
        decision: "noise",
        reason: "noise_job_change",
        detail: "Work-anniversary post",
      };
    }
    if (QUALITY_PROMOTION_PATTERN.test(post)) {
      if (!leader && !workPost) {
        return {
          decision: "noise",
          reason: "noise_job_change",
          detail: "Promotion of an individual contributor",
        };
      }
      hints.push(leader ? "leader_promotion" : "promotion");
    }
  }

  // 7. Awards and recognition (a work win by the team is left to the judge).
  if (QUALITY_AWARD_PATTERN.test(post)) {
    if (!leader && !workPost) {
      return {
        decision: "noise",
        reason: "noise_award",
        detail: "Award / recognition post",
      };
    }
    hints.push(leader ? "leader_award" : "award");
  }

  // 8. Personal life and off-topic posts.
  if (QUALITY_PERSONAL_PATTERN.test(post)) {
    const hits = techTopicHits(post);
    const aboutWork =
      QUALITY_FUNDING_LAUNCH_PATTERN.test(post) ||
      hits >= QUALITY_PERSONAL_ESCAPE_MIN_HITS ||
      (leader && hits >= 1);
    if (!aboutWork) {
      return {
        decision: "noise",
        reason: "noise_personal",
        detail: "Personal / off-topic post",
      };
    }
  }

  // 9-10. The rep's comment says nothing about work. A leader's post goes
  //       to the judge whatever the comment.
  if (comment && !workPost && !leader) {
    if (isCongratsComment(comment)) {
      return {
        decision: "noise",
        reason: "noise_congrats",
        detail: "Congratulations comment",
      };
    }
    if (isGenericComment(comment)) {
      return {
        decision: "noise",
        reason: "noise_generic_comment",
        detail: "Generic comment (emoji / praise)",
      };
    }
  }

  if (leader) hints.push("leader_author");
  if (workPost) hints.push("work_post");
  return { decision: "undecided", hints };
}
