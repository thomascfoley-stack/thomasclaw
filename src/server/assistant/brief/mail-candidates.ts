import {
  briefMailInputSchema,
  type BriefMailInput,
  type BriefMailSkipReason,
} from "./mail-candidates.schema";

// Only mail that is not inbound mail is dropped here. Automated, list and
// copied mail goes on to triage (triage.ts): bank alerts and failed payments
// are auto-generated, a team's security@ group carries list headers, and a
// question can be asked by name of someone only copied.
const excludedLabels = new Set(["SPAM", "TRASH", "SENT", "DRAFT"]);

export function selectBriefMail(input: BriefMailInput) {
  const { ownAddresses, messages, limit } = briefMailInputSchema.parse(input);
  const own = new Set(ownAddresses);
  const seen = new Set<string>();
  const candidates: {
    id: string;
    from: string;
    sender: string;
    to: string[];
    cc: string[];
    subject: string;
    date: string;
    snippet: string;
    labelIds: string[];
    headers: { name: string; value: string }[];
    source: "gmail";
    tainted: true;
  }[] = [];
  const skipped: { id: string; reason: BriefMailSkipReason }[] = [];

  for (const message of messages) {
    let reason: BriefMailSkipReason | null = null;
    if (seen.has(message.id)) {
      reason = "duplicate";
    } else if (message.labelIds.some((label) => excludedLabels.has(label))) {
      reason = "excluded_label";
    } else if (own.has(message.from)) {
      reason = "own_message";
    } else if (candidates.length >= limit) {
      reason = "limit";
    }

    seen.add(message.id);
    if (reason) {
      skipped.push({ id: message.id, reason });
      continue;
    }

    candidates.push({
      id: message.id,
      from: message.from,
      sender: message.sender.slice(0, 300) || message.from,
      to: message.to,
      cc: message.cc,
      subject: message.subject.slice(0, 300),
      date: message.date,
      snippet: message.snippet.slice(0, 300),
      labelIds: message.labelIds,
      headers: message.headers,
      source: "gmail",
      tainted: true,
    });
  }

  return { candidates, skipped };
}
