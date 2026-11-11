import { agentLabel } from "~/server/api/routers/trustclaw/agent/agent-identity";

// The standup's words: what each agent is asked, how its answer is read,
// and the one message posted in the Standup room. Pure.

export const NOTHING_TO_REPORT = "NOTHING_TO_REPORT";
export const MAX_NEEDS_PER_AGENT = 2;
const LINE_MAX = 400;
const NEED_MAX = 300;
const FLAG_TITLE_MAX = 140;
const ACTIVE_WITHIN_MS = 7 * 86_400_000;

export type StandupFacts = {
  runs: number;
  failed: number;
  openFlags: string[];
};

export function buildStandupPrompt(p: {
  name: string;
  role: string | null;
  ownerName: string;
  dayLabel: string;
  sinceLabel: string;
  facts: StandupFacts;
}): string {
  const owner = p.ownerName;
  const work =
    p.facts.runs === 0
      ? `None of your scheduled work ran since the last standup (${p.sinceLabel}).`
      : `Since the last standup (${p.sinceLabel}) your scheduled work ran ${p.facts.runs} ${p.facts.runs === 1 ? "time" : "times"}${p.facts.failed ? `, ${p.facts.failed} of them failed` : ""}.`;
  const waiting = p.facts.openFlags.length
    ? `Already waiting on ${owner} from you: ${p.facts.openFlags
        .slice(0, 5)
        .map((title) => `"${title}"`)
        .join(", ")}. Don't repeat these unless one became urgent.`
    : null;
  return [
    "<standup>",
    `It's the morning standup, ${p.dayLabel}. ${owner} reads every agent's update together in the Standup room.`,
    `Report as ${agentLabel(p.name, p.role)}, in your own voice, from this thread, your memory and anything you can read. You can't send, post, schedule, save or change anything here, and you don't need to: just report.`,
    work,
    waiting,
    `Answer in exactly this shape, at most two short sentences per line:\nDONE: what you did since the last standup\nTODAY: what you will do today\nNEEDS: what you need from ${owner}, or "nothing"`,
    `Use at most two read tool calls, or none. If you have nothing to report at all, reply with exactly ${NOTHING_TO_REPORT}.`,
    "</standup>",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type StandupReport =
  | { kind: "nothing" }
  | { kind: "report"; done: string; today: string; needs: string[] };

type Field = "done" | "today" | "needs";

const LABELS: Array<[RegExp, Field]> = [
  [/^(?:done|did|yesterday|since(?: the)? last standup)$/i, "done"],
  [/^(?:today|will do|plan|planned|next)$/i, "today"],
  [/^(?:needs?|needs? from (?:you|\w+)|blockers?|asks?)$/i, "needs"],
];
const LABEL_LINE = /^([a-z][a-z ]{1,30}?)\s*[:–—-]\s*(.*)$/i;
const NONE =
  /^(?:nothing|none|n\/?a|no|nope|-+|—|no needs?|nothing needed|not right now|all good|nothing (?:right now|today|for now|yet|from you|at the moment))[.!]?$/i;

function cleanLine(line: string): string {
  return line
    .replace(/[*_`]+/g, "")
    .replace(/^\s*(?:#+|[-*•]|\d+[.)])\s*/, "")
    .trim();
}

function clamp(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function isNone(text: string): boolean {
  return NONE.test(text.trim());
}

function fieldOf(label: string): Field | null {
  const wanted = label.trim();
  return LABELS.find(([re]) => re.test(wanted))?.[1] ?? null;
}

// Reads an agent's answer. Labelled lines win; an answer with no labels is
// kept whole as what it did, so a chatty agent still gets its say.
export function parseStandupReply(text: string): StandupReport {
  const raw = text.trim();
  if (!raw) return { kind: "nothing" };
  const lines: Record<Field, string[]> = { done: [], today: [], needs: [] };
  let current: Field | null = null;
  let labelled = false;
  for (const rawLine of raw.split("\n")) {
    const line = cleanLine(rawLine);
    if (!line) continue;
    const match = LABEL_LINE.exec(line);
    const field = match?.[1] ? fieldOf(match[1]) : null;
    if (field) {
      labelled = true;
      current = field;
      if (match?.[2]?.trim()) lines[field].push(match[2].trim());
      continue;
    }
    if (current) lines[current].push(line);
  }
  if (!labelled) {
    if (raw.includes(NOTHING_TO_REPORT)) return { kind: "nothing" };
    return { kind: "report", done: clamp(raw, LINE_MAX), today: "", needs: [] };
  }
  const done = clamp(lines.done.join(" "), LINE_MAX);
  const today = clamp(lines.today.join(" "), LINE_MAX);
  const needItems =
    lines.needs.length === 1
      ? (lines.needs[0] ?? "").split(/;\s+/)
      : lines.needs;
  const needs = needItems
    .map((need) => clamp(need, NEED_MAX))
    .filter((need) => need && !isNone(need))
    .slice(0, MAX_NEEDS_PER_AGENT);
  const empty = (s: string) => !s || isNone(s);
  if (empty(done) && empty(today) && needs.length === 0) {
    return { kind: "nothing" };
  }
  return {
    kind: "report",
    done: empty(done) ? "" : done,
    today: empty(today) ? "" : today,
    needs,
  };
}

export type StandupSection = { name: string; role: string | null } & (
  | { kind: "report"; done: string; today: string; needs: string[] }
  | { kind: "nothing" }
  | { kind: "skipped"; reason: string }
);

// The one message in the Standup room: a section per agent under its name.
export function renderStandupPost(
  dayLabel: string,
  sections: StandupSection[],
): string {
  const body = sections.map((s) => {
    const heading = `### ${agentLabel(s.name, s.role)}`;
    if (s.kind === "nothing") return `${heading}\nNothing to report.`;
    if (s.kind === "skipped") return `${heading}\nDidn't report: ${s.reason}.`;
    return [
      heading,
      `- **Since the last standup:** ${s.done || "Nothing new."}`,
      `- **Today:** ${s.today || "Nothing planned."}`,
      `- **Needs from you:** ${s.needs.length ? s.needs.join("; ") : "Nothing."}`,
    ].join("\n");
  });
  const quiet = sections.length === 0 ? ["No agents to hear from."] : [];
  return [`**Standup · ${dayLabel}**`, ...body, ...quiet].join("\n\n");
}

// One Needs-you item per thing an agent asked for in its update.
export function standupFlags(
  needs: string[],
  dayLabel: string,
): Array<{ title: string; detail: string }> {
  return needs.slice(0, MAX_NEEDS_PER_AGENT).map((need) => {
    const title = clamp(need, FLAG_TITLE_MAX);
    return {
      title,
      detail:
        title === need
          ? `Raised in the standup on ${dayLabel}.`
          : `${need}\n\nRaised in the standup on ${dayLabel}.`,
    };
  });
}

// An agent with no recent thread activity, no live jobs and nothing open has
// nothing to report, so it gets its one line without a model call.
export function needsStandupCall(
  activity: {
    lastActivityAt: Date | null;
    enabledJobs: number;
    openFlags: number;
  },
  now: Date,
): boolean {
  if (activity.enabledJobs > 0 || activity.openFlags > 0) return true;
  return (
    activity.lastActivityAt !== null &&
    now.getTime() - activity.lastActivityAt.getTime() <= ACTIVE_WITHIN_MS
  );
}
