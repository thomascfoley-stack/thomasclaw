import "server-only";

// Block Kit builders for Radar's Slack messages (docs/competitor-radar.md
// section 7). Pure: every builder returns messages that pass
// validateSlackMessage (<= 45 blocks, <= 3800 chars, sections <= 3000,
// header <= 150, fallback <= 300) and chunks into more messages otherwise.
// Scraped LinkedIn text is untrusted: it always goes through escapeMrkdwn,
// and links only through slackLink.
import moment from "moment-timezone";
import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackMessage,
} from "~/server/clients/radar-slack";
import {
  APIFY_BILLING_URL,
  QUALITY_STRENGTH_LABELS,
  RADAR_PUBLISH,
  RADAR_ROSTER,
  RADAR_TIMING,
  REP_EVENT_LABELS,
  TIER_LABELS,
  TIER_RANK,
  TRACKED_ROLE_LABELS,
} from "./config";
import { shortPersonName } from "./linkedin";
import { isPlanLimitScanError, planLimitScanDetail } from "./plan-limit";
import {
  ROSTER_TRUNCATION_IMPACT,
  rosterTruncationBreakdown,
  rosterTruncationNotice,
  type RosterTruncationSummary,
} from "./roster-truncation";
import {
  ROSTER_PURPOSES,
  TRACKED_ROLES,
  type AnnouncedCeoLeadStatus,
  type DigSkipReason,
  type RepEventSource,
  type RepEventType,
  type ScanKind,
  type ScanStatus,
  type Tier,
  type TrackedRole,
} from "./types";

// ---- Escaping and links ----

const BROADCAST_MENTION = /@(channel|here|everyone)\b/gi;

// Slack's three control characters, plus a zero-width space that stops
// "@channel" / "@here" / "@everyone" from ever becoming a broadcast mention.
export function escapeMrkdwn(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(BROADCAST_MENTION, "@​$1");
}

const MAX_LINK_URL = 1000;

// `<url|label>` only for a clean URL (no <, >, | or whitespace); otherwise the
// escaped label alone. URLs come only from sanitised *Url columns.
export function slackLink(url: string | null, label: string): string {
  const text = escapeMrkdwn(label);
  if (!url || /[<>|\s]/.test(url)) return text;
  const href = url.replace(/&/g, "&amp;");
  if (href.length > MAX_LINK_URL) return text;
  return `<${href}|${text}>`;
}

export function formatPtLabel(d: Date): string {
  return `${moment(d).tz(RADAR_TIMING.timeZone).format("MMM D, h:mm A")} PT`;
}

// ---- Small text helpers ----

function cut(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

// Escaped, length-capped untrusted text.
function esc(s: string, max: number): string {
  return escapeMrkdwn(cut(s, max));
}

// Plain text for fallback_text (Slack notifications): no entities, no
// broadcast mentions, <= 300 chars.
function plainFallback(s: string): string {
  const t = s
    .replace(/[<>]/g, "")
    .replace(/&/g, "and")
    .replace(BROADCAST_MENTION, "@​$1");
  return cut(t, SLACK_LIMITS.fallbackText);
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

const shortName = shortPersonName;

function header(text: string): SlackBlock {
  return {
    type: "header",
    text: {
      type: "plain_text",
      text: cut(text, SLACK_LIMITS.headerText),
      emoji: true,
    },
  };
}

// verbatim: scraped third-party text (post excerpts, names, titles, company
// names) must not be auto-linked; only the <url|label> links built here are.
function section(text: string): SlackBlock {
  return { type: "section", text: { type: "mrkdwn", text, verbatim: true } };
}

function context(text: string): SlackBlock {
  return {
    type: "context",
    elements: [{ type: "mrkdwn", text, verbatim: true }],
  };
}

const TIER_EMOJI: Record<Tier, string> = {
  super: ":red_circle:",
  hot: ":large_orange_circle:",
  warm: ":white_circle:",
  cooled: ":black_circle:",
};

// ---- Packing: lines -> sections -> messages ----

type Line = { text: string; ids: string[] };
type Group = { head: Line; contHead: string | null; lines: Line[] };
type Chunk = {
  sections: string[];
  ids: string[];
  chars: number;
  groups: number;
};
type Budget = { maxSections: number; maxChars: number; maxGroups?: number };

const SECTION_MAX = SLACK_LIMITS.sectionText;
const HEADER_SUFFIX_RESERVE = 12; // " (12/34)" on continuation headers

function sectionize(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const last = out.length - 1;
    const prev = out[last];
    if (prev !== undefined && prev.length + 1 + line.length <= SECTION_MAX) {
      out[last] = `${prev}\n${line}`;
    } else {
      out.push(line);
    }
  }
  return out;
}

// Each group starts its own section and, when it fits, stays in one message;
// a group too large for an empty message is split by line with `contHead`
// repeated at the top of the next message.
function packGroups(groups: readonly Group[], b: Budget): Chunk[] {
  const chunks: Chunk[] = [];
  const empty = (): Chunk => ({ sections: [], ids: [], chars: 0, groups: 0 });
  let cur = empty();
  const flush = () => {
    if (cur.sections.length > 0) chunks.push(cur);
    cur = empty();
  };

  const append = (
    line: Line,
    startSection: boolean,
    contHead: string | null,
  ) => {
    const last = cur.sections.length - 1;
    const prev = cur.sections[last];
    if (
      !startSection &&
      prev !== undefined &&
      prev.length + 1 + line.text.length <= SECTION_MAX &&
      cur.chars + 1 + line.text.length <= b.maxChars
    ) {
      cur.sections[last] = `${prev}\n${line.text}`;
      cur.chars += 1 + line.text.length;
    } else if (
      cur.sections.length + 1 <= b.maxSections &&
      cur.chars + line.text.length <= b.maxChars
    ) {
      cur.sections.push(line.text);
      cur.chars += line.text.length;
    } else {
      flush();
      const text = contHead ? `${contHead}\n${line.text}` : line.text;
      cur.sections.push(text);
      cur.chars += text.length;
      cur.groups = 1;
    }
    cur.ids.push(...line.ids);
  };

  for (const g of groups) {
    const secs = sectionize([g.head.text, ...g.lines.map((l) => l.text)]);
    const chars = secs.reduce((n, s) => n + s.length, 0);
    if (
      cur.sections.length > 0 &&
      (cur.sections.length + secs.length > b.maxSections ||
        cur.chars + chars > b.maxChars ||
        (b.maxGroups != null && cur.groups + 1 > b.maxGroups))
    ) {
      flush();
    }
    cur.groups += 1;
    append(g.head, true, null);
    for (const line of g.lines) append(line, false, g.contHead);
  }
  flush();
  return chunks;
}

function budgetFor(
  fixedBlocks: SlackBlock[],
  fallbackReserve: number,
): {
  maxSections: number;
  maxChars: number;
} {
  const fixedChars = fixedBlocks.reduce((n, block) => {
    switch (block.type) {
      case "header":
      case "section":
        return n + block.text.text.length;
      case "context":
        return n + block.elements.reduce((m, e) => m + e.text.length, 0);
      case "divider":
        return n;
    }
  }, 0);
  return {
    maxSections: RADAR_PUBLISH.targetBlocks - fixedBlocks.length,
    maxChars:
      RADAR_PUBLISH.maxMessageChars -
      fixedChars -
      fallbackReserve -
      HEADER_SUFFIX_RESERVE,
  };
}

// ---- 7.1 Signal digest ----

export type DigestSignal = {
  id: string;
  actionLabel: string;
  actionUrl: string;
  repName: string;
  repRoleLabel: string;
  competitorName: string;
  personName: string | null;
  personTitle: string | null;
  personIsIcpBuyer: boolean;
  authorIsCompany: boolean;
  text: string | null;
  // Signal quality (4.9): the verdict's strength and reason.
  quality?: { strength: 1 | 2 | 3; reason: string } | null;
};

export type DigestCompany = {
  companyId: string;
  name: string;
  tier: Tier;
  tierReason: string;
  dashboardUrl: string;
  signals: DigestSignal[];
};

export type DigestMeta = {
  scanLabel: string;
  dashboardUrl: string;
  totalSignals: number;
  tierCounts: { super: number; hot: number; warm: number };
};

function digestSignalLine(s: DigestSignal, companyName: string): Line {
  const rep = esc(shortName(s.repName) ?? s.repName, 40);
  const repWho = `${esc(s.competitorName, 40)} ${esc(s.repRoleLabel, 40)}`;
  let target: string;
  if (s.authorIsCompany) {
    target = `${esc(companyName, 60)} (company page)`;
  } else {
    const parts = [shortName(s.personName), s.personTitle]
      .filter((p): p is string => !!p && !!p.trim())
      .map((p, i) => esc(p, i === 0 ? 40 : 80));
    target = parts.length > 0 ? parts.join(", ") : "Unknown author";
  }
  const star = s.personIsIcpBuyer && !s.authorIsCompany ? " ★" : "";
  let text = `• ${slackLink(s.actionUrl, cut(s.actionLabel, 40))} · ${rep} (${repWho}) → ${target}${star}`;
  if (s.text?.trim()) {
    text += `\n   _"${esc(s.text, RADAR_PUBLISH.excerptChars)}"_`;
  }
  if (s.quality?.reason.trim()) {
    text += `\n   ${qualityLine(s.quality)}`;
  }
  return { text, ids: [s.id] };
}

// "Strength ●●○ Solid · <reason>" (the judge's or the rule's reason).
export function qualityLine(q: {
  strength: 1 | 2 | 3;
  reason: string;
}): string {
  const dots = "●".repeat(q.strength) + "○".repeat(3 - q.strength);
  return `Strength ${dots} ${QUALITY_STRENGTH_LABELS[q.strength]} · ${esc(q.reason, 120)}`;
}

function digestGroup(c: DigestCompany): Group {
  const emoji = TIER_EMOJI[c.tier];
  const head = `${emoji} *${slackLink(c.dashboardUrl, cut(c.name, 80))}* · ${TIER_LABELS[c.tier]} · ${esc(c.tierReason, 200)}`;
  const shown = c.signals.slice(0, RADAR_PUBLISH.maxSignalsPerCompany);
  const rest = c.signals.slice(RADAR_PUBLISH.maxSignalsPerCompany);
  const lines = shown.map((s) => digestSignalLine(s, c.name));
  if (rest.length > 0) {
    lines.push({
      // The "+N more" signals count as published with this message.
      text: `• +${rest.length} more on ${slackLink(c.dashboardUrl, "Radar")}`,
      ids: rest.map((s) => s.id),
    });
  }
  return {
    head: { text: head, ids: [] },
    contHead: `${emoji} *${esc(c.name, 60)}* (cont.)`,
    lines,
  };
}

function compareDigestCompanies(a: DigestCompany, b: DigestCompany): number {
  return (
    TIER_RANK[b.tier] - TIER_RANK[a.tier] ||
    b.signals.length - a.signals.length ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}

export function buildDigestMessages(
  companies: readonly DigestCompany[],
  meta: DigestMeta,
): Array<{ message: SlackMessage; signalIds: string[] }> {
  const withSignals = companies.filter((c) => c.signals.length > 0);
  if (withSignals.length === 0) return [];
  const ordered = [...withSignals].sort(compareDigestCompanies);

  const total = meta.totalSignals;
  const superN = ordered.filter((c) => c.tier === "super").length;
  const hotN = ordered.filter((c) => c.tier === "hot").length;
  const tierParts = [
    superN > 0 ? `${superN} Super` : null,
    hotN > 0 ? `${hotN} Hot` : null,
  ].filter((p): p is string => p != null);
  const fallbackText = plainFallback(
    `Competitor Radar: ${plural(total, "new signal", "new signals")} across ${plural(ordered.length, "account", "accounts")}${tierParts.length > 0 ? ` (${tierParts.join(", ")})` : ""}`,
  );

  const baseHeader = `Competitor Radar · ${plural(total, "new signal", "new signals")}`;
  const tc = meta.tierCounts;
  const contextBlock = context(
    `${esc(meta.scanLabel, 80)} · ${tc.super} Super · ${tc.hot} Hot · ${tc.warm} Warm · ${slackLink(meta.dashboardUrl, "Open Radar")}`,
  );

  const chunks = packGroups(
    ordered.map(digestGroup),
    budgetFor([header(baseHeader), contextBlock], fallbackText.length),
  );

  return chunks.map((chunk, i) => ({
    message: {
      fallbackText,
      blocks: [
        header(
          i === 0 ? baseHeader : `${baseHeader} (${i + 1}/${chunks.length})`,
        ),
        contextBlock,
        ...chunk.sections.map(section),
      ],
    },
    signalIds: chunk.ids,
  }));
}

// ---- 7.2 Escalation alert ----

export type EscalationItem = {
  companyId: string;
  name: string;
  fromTier: Tier | null;
  toTier: "hot" | "super";
  tierReason: string;
  people30d: number;
  signals30d: number;
  competitors30d: string[];
  icpFit: number | null;
  dashboardUrl: string;
};

function escalationGroup(e: EscalationItem): Group {
  const from = e.fromTier ? TIER_LABELS[e.fromTier] : "New";
  const competitors = e.competitors30d.slice(0, 10).join(", ");
  const text = [
    `*${slackLink(e.dashboardUrl, cut(e.name, 80))}*  ${from} → *${TIER_LABELS[e.toTier]}*`,
    esc(e.tierReason, 200),
    `People reached (30d): ${e.people30d} · Signals (30d): ${e.signals30d} · Competitors: ${competitors ? esc(competitors, 300) : "–"} · ICP fit: ${e.icpFit ?? "–"}`,
  ].join("\n");
  return { head: { text, ids: [e.companyId] }, contHead: null, lines: [] };
}

export function buildEscalationMessages(
  items: readonly EscalationItem[],
  meta: { dashboardUrl: string },
): Array<{ message: SlackMessage; companyIds: string[] }> {
  if (items.length === 0) return [];
  const byId = new Map(items.map((e) => [e.companyId, e]));
  const contextBlock = context(slackLink(meta.dashboardUrl, "Open Radar"));
  const chunks = packGroups(items.map(escalationGroup), {
    ...budgetFor(
      [header(":rotating_light: Accounts escalated"), contextBlock],
      SLACK_LIMITS.fallbackText,
    ),
    maxGroups: RADAR_PUBLISH.maxEscalationsPerMessage,
  });

  return chunks.map((chunk) => {
    const only =
      chunk.ids.length === 1 ? byId.get(chunk.ids[0] ?? "") : undefined;
    const fallbackText = only
      ? plainFallback(
          `Escalation: ${cut(only.name, 120)} is now ${TIER_LABELS[only.toTier]}`,
        )
      : plainFallback(`Escalations: ${chunk.ids.length} accounts moved up`);
    return {
      message: {
        fallbackText,
        blocks: [
          header(
            only
              ? ":rotating_light: Account escalated"
              : ":rotating_light: Accounts escalated",
          ),
          ...chunk.sections.map(section),
          contextBlock,
        ],
      },
      companyIds: chunk.ids,
    };
  });
}

// ---- 7.6 CEO leads (docs/competitor-radar.md 4.8) ----

export type CeoLeadEngagement = {
  actionLabel: string;
  actionUrl: string | null;
  repName: string;
  repRoleLabel: string;
  personName: string | null;
};

export type CeoLeadItem = {
  leadId: string;
  status: AnnouncedCeoLeadStatus;
  companyName: string;
  dashboardUrl: string;
  competitorName: string;
  ceoName: string;
  ceoActionLabel: string;
  ceoActionUrl: string | null;
  authorName: string | null;
  authorTitle: string | null;
  repsChecked: number;
  corroborationWindowDays: number;
  watchUntil: Date;
  tierReason: string | null;
  skipReason: DigSkipReason | null;
  engagements: CeoLeadEngagement[];
};

const CEO_LEAD_EMOJI: Record<AnnouncedCeoLeadStatus, string> = {
  digging: ":mag:",
  corroborated: ":red_circle:",
  none_found: ":white_circle:",
};

function ceoLeadAuthor(i: CeoLeadItem): string {
  const parts = [shortName(i.authorName), i.authorTitle]
    .filter((p): p is string => !!p && !!p.trim())
    .map((p, idx) => esc(p, idx === 0 ? 40 : 80));
  return parts.length > 0 ? parts.join(", ") : "someone";
}

function ceoLeadGroup(i: CeoLeadItem): Group {
  const company = `*${slackLink(i.dashboardUrl, cut(i.companyName, 80))}*`;
  const competitor = esc(i.competitorName, 40);
  const ceo = esc(shortName(i.ceoName) ?? i.ceoName, 40);
  const action = slackLink(i.ceoActionUrl, cut(i.ceoActionLabel, 40));
  const trigger = `${competitor} CEO ${ceo} ${action} → ${ceoLeadAuthor(i)}`;
  const emoji = CEO_LEAD_EMOJI[i.status];
  let head: string;
  const lines: Line[] = [];
  switch (i.status) {
    case "digging":
      head = `${emoji} ${company} · ${trigger}\n   Lead found: digging into ${competitor}'s reps for engagement there.`;
      break;
    case "corroborated":
      head = `${emoji} ${company} · *Super* · ${esc(i.tierReason ?? `${i.competitorName} CEO + a rep engaged here`, 200)}\n   ${trigger}`;
      for (const e of i.engagements.slice(0, 3)) {
        const rep = esc(shortName(e.repName) ?? e.repName, 40);
        const target = e.personName
          ? esc(shortName(e.personName) ?? e.personName, 40)
          : "someone there";
        lines.push({
          text: `• ${slackLink(e.actionUrl, cut(e.actionLabel, 40))} · ${rep} (${competitor} ${esc(e.repRoleLabel, 40)}) → ${target}`,
          ids: [],
        });
      }
      break;
    case "none_found": {
      const why =
        i.skipReason === "cooldown"
          ? "; dug recently, stored engagement only"
          : i.skipReason === "competitor_recently_dug"
            ? `; ${competitor}'s reps were dug recently, stored engagement only`
            : i.skipReason === "no_reps"
              ? "; no active reps to dig"
              : i.skipReason === "dig_failed"
                ? "; the dig runs failed"
                : "";
      head = `${emoji} ${company} · ${trigger}\n   No ${competitor} rep engagement there in ${i.corroborationWindowDays} days (${plural(i.repsChecked, "rep", "reps")} checked${why}). Watching until ${esc(moment(i.watchUntil).tz(RADAR_TIMING.timeZone).format("MMM D"), 20)}.`;
      break;
    }
  }
  return { head: { text: head, ids: [i.leadId] }, contHead: null, lines };
}

const CEO_LEAD_ORDER: Record<AnnouncedCeoLeadStatus, number> = {
  corroborated: 0,
  digging: 1,
  none_found: 2,
};

export function buildCeoLeadMessages(
  items: readonly CeoLeadItem[],
  meta: { dashboardUrl: string },
): Array<{ message: SlackMessage; leadIds: string[] }> {
  if (items.length === 0) return [];
  const ordered = [...items].sort(
    (a, b) =>
      CEO_LEAD_ORDER[a.status] - CEO_LEAD_ORDER[b.status] ||
      (a.companyName < b.companyName
        ? -1
        : a.companyName > b.companyName
          ? 1
          : 0),
  );
  const contextBlock = context(
    `A competitor CEO engaged with someone at these accounts. Super needs another rep of the same competitor there too. ${slackLink(meta.dashboardUrl, "Open Radar")}`,
  );
  const chunks = packGroups(ordered.map(ceoLeadGroup), {
    ...budgetFor(
      [header(":mag: CEO leads"), contextBlock],
      SLACK_LIMITS.fallbackText,
    ),
    maxGroups: RADAR_PUBLISH.maxEscalationsPerMessage,
  });
  return chunks.map((chunk) => {
    const wanted = new Set(chunk.ids);
    const inChunk = ordered.filter((i) => wanted.has(i.leadId));
    const confirmed = inChunk.filter((i) => i.status === "corroborated").length;
    const fallbackText = plainFallback(
      `CEO leads: ${plural(inChunk.length, "update", "updates")}${confirmed > 0 ? ` (${confirmed} confirmed, now Super)` : ""}`,
    );
    return {
      message: {
        fallbackText,
        blocks: [
          header(":mag: CEO leads"),
          ...chunk.sections.map(section),
          contextBlock,
        ],
      },
      leadIds: chunk.ids,
    };
  });
}

// ---- 7.3 Roster digest ----

export type RosterChangeItem = {
  type: RepEventType;
  name: string;
  roleLabel: string | null;
  competitorName: string;
  linkedinUrl: string;
  fromValue: string | null;
  toValue: string | null;
  source: RepEventSource;
  actorEmail: string | null;
};

const ENTRY_LINE_MAX = 1200;

// "+3: a, b, c" split over several lines when long.
function entryLines(
  prefix: string,
  entries: readonly string[],
  sep = ", ",
): string[] {
  const lines: string[] = [];
  let cur = prefix;
  let curHasEntry = false;
  for (const entry of entries) {
    const next = curHasEntry ? `${cur}${sep}${entry}` : `${cur}${entry}`;
    if (curHasEntry && next.length > ENTRY_LINE_MAX) {
      lines.push(cur);
      cur = `   ${entry}`;
    } else {
      cur = next;
    }
    curHasEntry = true;
  }
  if (curHasEntry) lines.push(cur);
  return lines;
}

function isTrackedRole(v: string): v is TrackedRole {
  return (TRACKED_ROLES as readonly string[]).includes(v);
}

function roleText(v: string | null): string {
  if (!v) return "none";
  return isTrackedRole(v) ? TRACKED_ROLE_LABELS[v] : cut(v, 60);
}

function personLink(c: RosterChangeItem): string {
  return slackLink(c.linkedinUrl, cut(c.name, 60));
}

function withRole(c: RosterChangeItem): string {
  return c.roleLabel
    ? `${personLink(c)} (${esc(c.roleLabel, 40)})`
    : personLink(c);
}

function becameCeo(c: RosterChangeItem): boolean {
  const v = (c.toValue ?? "").trim().toLowerCase();
  return !["", "false", "0", "no", "not_ceo"].includes(v);
}

function competitorGroup(
  competitorName: string,
  changes: readonly RosterChangeItem[],
  bulk: boolean,
): Group | null {
  const of = (t: RepEventType) => changes.filter((c) => c.type === t);
  const lines: string[] = [];
  const joined = of("joined");
  if (!bulk && joined.length > 0) {
    lines.push(...entryLines(`+${joined.length}: `, joined.map(withRole)));
  }
  const departed = of("departed");
  if (departed.length > 0) {
    lines.push(
      ...entryLines(
        `−${departed.length}: `,
        departed.map((c) =>
          c.toValue
            ? `${withRole(c)} → now at ${esc(c.toValue, 80)}`
            : `${withRole(c)} → left`,
        ),
        "; ",
      ),
    );
  }
  const outOfScope = of("out_of_scope");
  if (outOfScope.length > 0) {
    lines.push(
      ...entryLines(
        "Out of scope: ",
        outOfScope.map((c) =>
          c.toValue
            ? `${personLink(c)} (now "${esc(c.toValue, 80)}")`
            : personLink(c),
        ),
      ),
    );
  }
  const roles = of("role_changed");
  if (roles.length > 0) {
    lines.push(
      ...entryLines(
        "Role: ",
        roles.map(
          (c) =>
            `${personLink(c)} ${escapeMrkdwn(roleText(c.fromValue))} → ${escapeMrkdwn(roleText(c.toValue))}`,
        ),
      ),
    );
  }
  const ceo = of("ceo_changed");
  if (ceo.length > 0) {
    lines.push(
      ...entryLines(
        "CEO: ",
        ceo.map((c) =>
          becameCeo(c)
            ? `${personLink(c)} is now CEO`
            : `${personLink(c)} is no longer CEO`,
        ),
      ),
    );
  }
  const removed = of("excluded");
  if (removed.length > 0) {
    lines.push(...entryLines("Removed: ", removed.map(personLink)));
  }
  const restored = of("restored");
  if (restored.length > 0) {
    lines.push(...entryLines("Restored: ", restored.map(personLink)));
  }
  if (lines.length === 0) return null;
  const name = `*${esc(competitorName, 60)}*`;
  return {
    head: { text: name, ids: [] },
    contHead: `${name} (cont.)`,
    lines: lines.map((text) => ({ text, ids: [] })),
  };
}

function manualLine(c: RosterChangeItem): string {
  const who = `${personLink(c)} (${esc(c.competitorName, 40)})`;
  const by = esc(c.actorEmail ?? "someone", 120);
  switch (c.type) {
    case "excluded":
      return `${who} removed by ${by}${c.toValue ? ` ("${esc(c.toValue, 120)}")` : ""}`;
    case "joined":
      return `${who} added (pinned) by ${by}`;
    case "restored":
      return `${who} restored by ${by}`;
    default:
      return `${who} ${REP_EVENT_LABELS[c.type].toLowerCase()} by ${by}`;
  }
}

function byName(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// A competitor added in Settings or by the agent in the last day, covered by
// this roster scan (docs/radar-competitors-plan.md section 5).
export type NewCompetitorItem = {
  name: string;
  categories: readonly string[];
  reps: number;
  ceos: number;
};

function newCompetitorLine(c: NewCompetitorItem): string {
  const categories =
    c.categories.length > 0
      ? ` (${c.categories.map((label) => esc(label, 40)).join(", ")})`
      : "";
  return `Added ${esc(c.name, 60)}${categories}: ${plural(c.reps, "rep", "reps")} found, ${plural(c.ceos, "CEO/founder", "CEOs/founders")}`;
}

function apifyBillingLink(): string {
  return slackLink(APIFY_BILLING_URL, "console.apify.com/billing");
}

export function buildRosterMessages(i: {
  changes: readonly RosterChangeItem[];
  activeByCompetitor: ReadonlyArray<{ name: string; active: number }>;
  runsFailed: number;
  // Roster runs the scan planned (four per competitor).
  runsTotal?: number;
  // Roster runs Apify refused to start (plan / monthly usage limit).
  planRefusedRuns: number;
  newCompetitors: readonly NewCompetitorItem[];
  // Roster runs that returned fewer people than their search has (Apify
  // free plan cap): null when every run was complete.
  truncation: RosterTruncationSummary | null;
  scanLabel: string;
  dashboardUrl: string;
}): SlackMessage[] {
  const auto = i.changes.filter((c) => c.source === "auto");
  const manual = i.changes.filter((c) => c.source === "manual");
  const joinedN = auto.filter((c) => c.type === "joined").length;
  const departedN = auto.filter((c) => c.type === "departed").length;
  const outN = auto.filter((c) => c.type === "out_of_scope").length;
  const bulk = joinedN > RADAR_ROSTER.bulkNoticeThreshold;

  const groups: Group[] = [];
  if (i.runsFailed > 0) {
    groups.push({
      head: {
        text: `:warning: ${i.runsFailed} of ${i.runsTotal ?? ROSTER_PURPOSES.length} roster runs failed - departures and role checks were not evaluated for the competitors they cover.`,
        ids: [],
      },
      contHead: null,
      lines:
        i.planRefusedRuns > 0
          ? [
              {
                text: `:no_entry: Apify refused to start ${plural(i.planRefusedRuns, "run", "runs")}: the account hit its monthly usage limit. Raise the limit or upgrade at ${apifyBillingLink()}.`,
                ids: [],
              },
            ]
          : [],
    });
  }
  if (i.truncation) {
    groups.push({
      head: {
        text: `:warning: ${escapeMrkdwn(rosterTruncationNotice(i.truncation))}`,
        ids: [],
      },
      contHead: null,
      lines: [
        {
          text: escapeMrkdwn(
            `${rosterTruncationBreakdown(i.truncation)}. ${ROSTER_TRUNCATION_IMPACT}`,
          ),
          ids: [],
        },
      ],
    });
  }
  if (bulk) {
    const perCompetitor = new Map<string, number>();
    for (const c of auto) {
      if (c.type !== "joined") continue;
      perCompetitor.set(
        c.competitorName,
        (perCompetitor.get(c.competitorName) ?? 0) + 1,
      );
    }
    const parts = [...perCompetitor.entries()]
      .sort((a, b) => b[1] - a[1] || byName(a[0], b[0]))
      .map(([name, n]) => `${esc(name, 40)} ${n}`);
    groups.push({
      head: {
        text: `Loaded ${plural(joinedN, "rep", "reps")}: ${parts.join(" · ")}`,
        ids: [],
      },
      contHead: null,
      lines: [],
    });
  }

  for (const c of [...i.newCompetitors].sort((a, b) =>
    byName(a.name, b.name),
  )) {
    groups.push({
      head: { text: newCompetitorLine(c), ids: [] },
      contHead: null,
      lines: [],
    });
  }

  const competitorNames = [...new Set(auto.map((c) => c.competitorName))].sort(
    byName,
  );
  for (const name of competitorNames) {
    const g = competitorGroup(
      name,
      auto.filter((c) => c.competitorName === name),
      bulk,
    );
    if (g) groups.push(g);
  }

  if (manual.length > 0) {
    groups.push({
      head: { text: "*Manual changes*", ids: [] },
      contHead: "*Manual changes* (cont.)",
      lines: manual.map((c) => ({ text: manualLine(c), ids: [] })),
    });
  }

  if (auto.length === 0 && manual.length === 0) {
    groups.push({
      head: { text: "No roster changes this week.", ids: [] },
      contHead: null,
      lines: [],
    });
  }

  const headerParts =
    joinedN + departedN + outN === 0
      ? ["no changes"]
      : [`+${joinedN}`, `−${departedN}`, `${outN} out of scope`];
  const title = i.truncation ? "Roster refresh (incomplete)" : "Roster refresh";
  const baseHeader = `${title} · ${headerParts.join(" · ")}`;
  const fallbackText = plainFallback(
    `${title}: +${joinedN} joined, −${departedN} departed, ${outN} out of scope`,
  );

  const active = [...i.activeByCompetitor]
    .sort((a, b) => b.active - a.active || byName(a.name, b.name))
    .slice(0, 12)
    .map((c) => `${esc(c.name, 40)} ${c.active}`)
    .join(" · ");
  const contextBlock = context(
    [
      esc(i.scanLabel, 80),
      active ? `Active reps: ${active}` : null,
      slackLink(i.dashboardUrl, "Open Radar → Reps"),
    ]
      .filter((p): p is string => p != null)
      .join(" · "),
  );

  const chunks = packGroups(
    groups,
    budgetFor([header(baseHeader), contextBlock], fallbackText.length),
  );
  return chunks.map((chunk, idx) => ({
    fallbackText,
    blocks: [
      header(
        idx === 0 ? baseHeader : `${baseHeader} (${idx + 1}/${chunks.length})`,
      ),
      ...chunk.sections.map(section),
      contextBlock,
    ],
  }));
}

// ---- 7.4 Scan notice ----

export type ScanNotice = {
  kind: ScanKind;
  status: ScanStatus;
  scanLabel: string;
  runsTotal: number;
  runsFailed: number;
  failedRuns: string[];
  planLimitRuns: number;
  baselineSignals: number;
  baselineReps: number;
  signalsExcluded: number;
  error: string | null;
  nextScanLabel: string | null;
  dashboardUrl: string;
  costUsd: number;
  // Roster scans: runs that succeeded but returned fewer people than their
  // search has (roster-truncation.ts); null / absent when none was.
  truncation?: RosterTruncationSummary | null;
};

// error "budget_exceeded" or "budget_exceeded: <detail>" (WP2 fills the
// detail, e.g. "Apify spend this month $402 ≥ budget $400").
const BUDGET_ERROR = /^budget_exceeded(?::\s*([\s\S]*))?$/;

// null -> nothing worth saying (a clean completed scan).
export function buildScanNoticeMessage(n: ScanNotice): SlackMessage | null {
  const label = esc(n.scanLabel, 80);
  const scanName = n.kind === "roster" ? "Roster refresh" : "Radar scan";
  const parts: string[] = [];
  let fallback: string | null = null;

  const budget = n.error ? BUDGET_ERROR.exec(n.error.trim()) : null;
  if (budget) {
    const given = (budget[1] ?? "").trim();
    const detail =
      given.length > 0
        ? given
        : "Apify spend this month reached the monthly budget";
    parts.push(
      `:money_with_wings: ${scanName} skipped: ${esc(detail, 300)} (Radar Settings).`,
    );
    fallback = `${scanName} skipped: monthly Apify budget reached`;
  } else if (n.status === "failed") {
    const planDetail = planLimitScanDetail(n.error);
    const why = planDetail
      ? esc(planDetail, 300)
      : n.error
        ? esc(n.error, 300)
        : `all ${n.runsTotal} Apify runs failed`;
    const next = n.nextScanLabel
      ? ` Next scan about ${esc(n.nextScanLabel, 60)}.`
      : "";
    parts.push(`:x: ${scanName} failed (${label}): ${why}.${next}`);
    fallback = `${scanName} failed (${n.scanLabel})`;
  } else if (n.status === "partial") {
    const shown = n.failedRuns.slice(0, 10).map((r) => esc(r, 60));
    const more =
      n.failedRuns.length > shown.length
        ? `, +${n.failedRuns.length - shown.length} more`
        : "";
    const list = shown.length > 0 ? ` (${shown.join(", ")}${more})` : "";
    parts.push(
      `:warning: ${scanName} partial: ${n.runsFailed} of ${n.runsTotal} Apify runs failed${list}. Signals from the other runs were published.`,
    );
    fallback = `${scanName} partial: ${n.runsFailed} of ${n.runsTotal} Apify runs failed`;
  }

  if (n.kind === "activity" && n.baselineSignals > 0) {
    parts.push(
      `:information_source: Baseline loaded for ${plural(n.baselineReps, "rep", "reps")}: ${plural(n.baselineSignals, "earlier signal", "earlier signals")} stored on the dashboard (not posted individually).`,
    );
    fallback ??= `Radar baseline loaded for ${plural(n.baselineReps, "rep", "reps")}`;
  }

  if (n.planLimitRuns > 0) {
    parts.push(
      isPlanLimitScanError(n.error)
        ? `:no_entry: ${plural(n.planLimitRuns, "Apify run was", "Apify runs were")} refused: the Apify account hit its monthly usage limit. Raise the limit or upgrade at ${apifyBillingLink()}; this is not a scraper failure.`
        : `:no_entry: ${plural(n.planLimitRuns, "Apify run was", "Apify runs were")} refused by the Apify plan (402 / usage or run limit). Upgrade the Apify plan; this is not a scraper failure.`,
    );
    fallback ??= `${scanName}: Apify plan limit reached`;
  }

  if (n.truncation) {
    const notice = rosterTruncationNotice(n.truncation);
    parts.push(
      `:warning: ${esc(notice, 400)}\n${esc(`${rosterTruncationBreakdown(n.truncation)}. ${ROSTER_TRUNCATION_IMPACT}`, 600)}`,
    );
    fallback ??= notice;
  }

  if (parts.length === 0 || fallback == null) return null;

  const contextText = [
    `Cost $${n.costUsd.toFixed(2)}`,
    n.kind === "activity"
      ? `${plural(n.signalsExcluded, "engagement", "engagements")} ignored: non-technical authors or competitors`
      : null,
    slackLink(n.dashboardUrl, "Open Radar"),
  ]
    .filter((p): p is string => p != null)
    .join(" · ");

  return {
    fallbackText: plainFallback(fallback),
    blocks: [...parts.map(section), context(contextText)],
  };
}

// ---- 7.5 Test message ----

export function buildTestMessage(a: {
  email: string;
  atLabel: string;
  dashboardUrl: string;
}): SlackMessage {
  return {
    fallbackText: "Competitor Radar test message",
    blocks: [
      header("Competitor Radar test"),
      section(
        `Sent by ${esc(a.email, 200)} at ${esc(a.atLabel, 60)}. If you can read this, Radar can post to this channel.`,
      ),
      context(slackLink(a.dashboardUrl, "Open Radar")),
    ],
  };
}

// ---- Account share and brief (docs/radar-redesign-plan.md 6.2) ----

export type AccountShare = {
  name: string;
  tier: Tier | null;
  bandLabel: string;
  dashboardUrl: string;
  asOfLabel: string;
  sharedBy: string;
  reasons: string[];
  tierReason: string | null;
  people: Array<{
    name: string | null;
    title: string | null;
    linkedinUrl: string | null;
    isIcpBuyer: boolean;
  }>;
  lead: {
    competitorName: string;
    ceoName: string;
    ceoActionLabel: string;
    ceoActionUrl: string | null;
    authorName: string | null;
    statusLine: string;
  } | null;
  signals: DigestSignal[];
};

const SHARE_MAX_PEOPLE = 6;
const SHARE_MAX_REASONS = 6;
const SHARE_MAX_SIGNALS = 3;

export function buildAccountShareMessage(a: AccountShare): SlackMessage {
  const emoji = a.tier ? TIER_EMOJI[a.tier] : ":white_circle:";
  const tier = a.tier ? TIER_LABELS[a.tier] : "Untiered";
  const title = `${emoji} ${cut(a.name, 60)} · ${tier} · ${cut(a.bandLabel, 20)}`;
  const blocks: SlackBlock[] = [
    header(title),
    context(
      `Shared by ${esc(a.sharedBy, 80)} · as of the ${esc(a.asOfLabel, 40)} scan · ${slackLink(a.dashboardUrl, "Open in Radar")}`,
    ),
  ];
  const why = a.reasons
    .slice(0, SHARE_MAX_REASONS)
    .map((r) => `• ${esc(r, 160)}`);
  if (a.tierReason && !a.reasons.includes(a.tierReason)) {
    why.push(`• ${esc(a.tierReason, 200)}`);
  }
  if (why.length > 0) blocks.push(section(`*Why*\n${why.join("\n")}`));
  if (a.people.length > 0) {
    const lines = a.people.slice(0, SHARE_MAX_PEOPLE).map((p) => {
      const name = shortName(p.name) ?? "Unknown person";
      const label = p.title ? `${name}, ${p.title}` : name;
      return `• ${slackLink(p.linkedinUrl, cut(label, 100))}${p.isIcpBuyer ? " ★" : ""}`;
    });
    if (a.people.length > SHARE_MAX_PEOPLE) {
      lines.push(`• +${a.people.length - SHARE_MAX_PEOPLE} more`);
    }
    blocks.push(section(`*People engaged*\n${lines.join("\n")}`));
  }
  if (a.lead) {
    const ceo = `${esc(shortName(a.lead.ceoName) ?? a.lead.ceoName, 40)}, ${esc(a.lead.competitorName, 40)} CEO ${slackLink(a.lead.ceoActionUrl, cut(a.lead.ceoActionLabel.toLowerCase(), 30))}${a.lead.authorName ? ` a post by ${esc(shortName(a.lead.authorName) ?? a.lead.authorName, 40)}` : ""}`;
    blocks.push(
      section(
        `*CEO lead · ${esc(a.lead.competitorName, 40)}*\n${ceo}\n${esc(a.lead.statusLine, 300)}`,
      ),
    );
  }
  if (a.signals.length > 0) {
    const lines = a.signals
      .slice(0, SHARE_MAX_SIGNALS)
      .map((s) => digestSignalLine(s, a.name).text);
    blocks.push(section(`*Latest*\n${lines.join("\n")}`));
  }
  return {
    fallbackText: plainFallback(
      `Radar: ${a.name} · ${tier} · ${a.bandLabel} · shared by ${a.sharedBy}`,
    ),
    blocks,
  };
}

export type BriefShareItem = {
  companyId: string;
  name: string;
  tier: Tier | null;
  bandLabel: string;
  reasons: string[];
  dashboardUrl: string;
};

export type BriefShareMeta = {
  windowLabel: string;
  asOfLabel: string;
  sentence: string;
  counts: { act: number; look: number; watch: number };
  dashboardUrl: string;
  sharedBy: string;
};

function briefGroup(label: string, items: readonly BriefShareItem[]): Group {
  return {
    head: { text: `*${esc(label, 40)}* (${items.length})`, ids: [] },
    contHead: `*${esc(label, 40)}* (cont.)`,
    lines: items.map((it) => {
      const emoji = it.tier ? TIER_EMOJI[it.tier] : ":white_circle:";
      const tier = it.tier ? ` · ${TIER_LABELS[it.tier]}` : "";
      const why = it.reasons
        .slice(0, 2)
        .map((r) => esc(r, 120))
        .join(" · ");
      return {
        text: `${emoji} *${slackLink(it.dashboardUrl, cut(it.name, 60))}*${tier}${why ? ` · ${why}` : ""}`,
        ids: [it.companyId],
      };
    }),
  };
}

export function buildBriefMessages(
  act: readonly BriefShareItem[],
  look: readonly BriefShareItem[],
  meta: BriefShareMeta,
): SlackMessage[] {
  const fallbackText = plainFallback(
    `Radar brief, ${meta.windowLabel}: ${meta.counts.act} act now, ${meta.counts.look} worth a look`,
  );
  const baseHeader = `Radar brief · ${cut(meta.windowLabel, 40)}`;
  const fixed = [
    header(baseHeader),
    section(esc(meta.sentence, 600)),
    context(
      `As of the ${esc(meta.asOfLabel, 40)} scan · ${meta.counts.act} act now · ${meta.counts.look} worth a look · ${meta.counts.watch} to watch · shared by ${esc(meta.sharedBy, 80)} · ${slackLink(meta.dashboardUrl, "Open Radar")}`,
    ),
  ];
  const groups: Group[] = [];
  if (act.length > 0) groups.push(briefGroup("Act now", act));
  if (look.length > 0) groups.push(briefGroup("Worth a look", look));
  if (groups.length === 0) return [{ fallbackText, blocks: fixed }];
  const chunks = packGroups(groups, budgetFor(fixed, fallbackText.length));
  return chunks.map((chunk, i) => ({
    fallbackText,
    blocks: [
      header(
        i === 0 ? baseHeader : `${baseHeader} (${i + 1}/${chunks.length})`,
      ),
      ...(i === 0 ? fixed.slice(1) : []),
      ...chunk.sections.map(section),
    ],
  }));
}

// What the approve dialog shows: the message as readable lines, links as
// their labels, mrkdwn emphasis stripped.
export function slackPreviewLines(m: SlackMessage): string[] {
  const strip = (t: string) =>
    t
      .replace(/<[^|>]+\|([^>]+)>/g, "$1")
      .replace(/<([^>]+)>/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/_([^_]+)_/g, "$1")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  const lines: string[] = [];
  for (const b of m.blocks) {
    switch (b.type) {
      case "header":
        lines.push(b.text.text.toUpperCase());
        break;
      case "section":
        lines.push(...strip(b.text.text).split("\n"));
        break;
      case "context":
        lines.push(strip(b.elements.map((e) => e.text).join(" · ")));
        break;
      case "divider":
        lines.push("");
        break;
    }
  }
  return lines;
}
