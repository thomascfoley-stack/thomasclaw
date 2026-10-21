import { HYDRADB_ICP_SUMMARY, LINKEDIN_TOUCH_LABELS } from "./config";
import type { LinkedinTouch } from "./types";

// The hidden message that starts a drafting run from the Radar page
// (docs/radar-redesign-plan.md 6.3, 6.4). The agent's system prompt carries
// the Radar tool rules; this message carries the one request.

export const RADAR_CONVERSATION_PREFIX = "Radar · ";
const TITLE_MAX = 80;

export function radarConversationTitle(companyName: string): string {
  const name = companyName.replace(/\s+/g, " ").trim();
  const room = TITLE_MAX - RADAR_CONVERSATION_PREFIX.length;
  return `${RADAR_CONVERSATION_PREFIX}${name.length > room ? `${name.slice(0, room - 1)}…` : name}`;
}

export type DraftRequest = {
  kind: "email_draft" | "linkedin_touch";
  companyId: string;
  companyName: string;
  person: { id: string; name: string | null; title: string | null } | null;
  touch: Exclude<LinkedinTouch, "like"> | null;
  instructions: string | null;
  supersedesId: string | null;
};

const TOUCH_GUIDANCE: Record<Exclude<LinkedinTouch, "like">, string> = {
  comment:
    "A comment on their post: two sentences at most, adds something to what they wrote (a question, a related experience), no link, no pitch.",
  connect:
    "A connection note: under 300 characters, names the post you read, says why you want to connect, no pitch.",
  dm: "A direct message: three to five sentences, references their post, one specific question or offer, easy to answer in one line.",
};

export function buildDraftRequestMessage(r: DraftRequest): string {
  const who = r.person
    ? `${r.person.name ?? "the person"}${r.person.title ? `, ${r.person.title}` : ""} (personId ${r.person.id})`
    : "the best person at the account (pick one from radar_account and pass their personId)";
  const what =
    r.kind === "email_draft"
      ? 'an outreach email (kind "email_draft": subject and body, plain text, under 150 words, one ask, no pitch in the first line; leave "to" out unless radar_account shows an address)'
      : `a LinkedIn ${r.touch ? LINKEDIN_TOUCH_LABELS[r.touch].toLowerCase() : "touch"} (kind "linkedin_touch", touch "${r.touch ?? "comment"}"). ${r.touch ? TOUCH_GUIDANCE[r.touch] : ""}`;
  const lines = [
    "<radar-draft-request>",
    `Draft ${what} for ${who} at ${r.companyName} (companyId ${r.companyId}).`,
    "Steps: 1) call radar_account for this companyId and read the person's posts, the judge's reason and the history (and radar_search, when you have it, for earlier notes, drafts and posts about the account and the person); 2) write the draft in the user's voice, answering their actual post; 3) call radar_propose_action with it" +
      (r.supersedesId ? ` and supersedesId "${r.supersedesId}"` : "") +
      "; 4) reply with one line saying what you drafted and why it fits.",
    "Never mention the competitor or its rep to the prospect. Never invent facts about the person or their company. Do not send anything.",
    `About us: ${HYDRADB_ICP_SUMMARY}`,
    ...(r.instructions ? [`The user adds: ${r.instructions}`] : []),
    "</radar-draft-request>",
  ];
  return lines.join("\n");
}
