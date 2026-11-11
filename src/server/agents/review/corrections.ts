import { parseAgentMessage } from "~/server/api/routers/trustclaw/agent/agent-directory";

// How the weekly scorecard tells the user's own turns apart and spots the
// ones that correct the agent. Pure; a heuristic by design, kept narrow so
// ordinary follow-ups ("no rush", "also add...") aren't counted.

const SCHEDULED_TASK = "<scheduled-task>";

// A message the user typed in the agent's thread: not a scheduled task's
// prompt, not another agent's question, not an automated run.
export function isUserTurn(text: string, source: string): boolean {
  if (source === "cron") return false;
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith(SCHEDULED_TASK)) return false;
  return parseAgentMessage(trimmed) === null;
}

const POLITE_NO = /^no\s+(?:problem|worries|rush|need|hurry)\b/i;
const OPENS_A_CORRECTION =
  /^(?:no\b|nope\b|wrong\b|incorrect\b|not quite\b|not what\b|that'?s not\b|that is not\b|this is not\b|this isn'?t\b|that isn'?t\b|actually\b|undo\b|redo\b|try again\b|you (?:forgot|missed|didn'?t|did not|got (?:it|that|this) wrong|misread|ignored|misunderstood)\b|i (?:said|asked for|meant|told you)\b|please (?:fix|redo|correct|try again)\b|fix (?:this|that|it)\b)/i;
const CORRECTS_ANYWHERE =
  /\b(?:that'?s (?:wrong|incorrect|not right|not correct|not what i)|not what i (?:asked|wanted|meant|said)|you(?:'ve| have)? got (?:it|that|this) wrong|try again|redo (?:it|this|that)|start over|you misunderstood|i didn'?t ask for)\b/i;

export function isCorrection(text: string): boolean {
  const t = text.trim();
  if (!t || POLITE_NO.test(t)) return false;
  return OPENS_A_CORRECTION.test(t) || CORRECTS_ANYWHERE.test(t);
}

export type ThreadEvent =
  | { role: "user"; at: Date; text: string; source: string }
  | { role: "assistant"; at: Date; regenerated: boolean };

// User turns that answer one of the agent's replies and push back on it.
export function correctionTurns(events: ThreadEvent[]): string[] {
  const ordered = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const found: string[] = [];
  let lastWasReply = false;
  for (const event of ordered) {
    if (event.role === "assistant") {
      lastWasReply = true;
      continue;
    }
    if (!isUserTurn(event.text, event.source)) continue;
    if (lastWasReply && isCorrection(event.text)) found.push(event.text.trim());
    lastWasReply = false;
  }
  return found;
}
