import {
  briefMailInputSchema,
  type BriefMailInput,
  type BriefMailSkipReason,
} from "./mail-candidates.schema";

const excludedLabels = new Set([
  "SPAM",
  "TRASH",
  "SENT",
  "DRAFT",
  "CATEGORY_PROMOTIONS",
  "CATEGORY_SOCIAL",
]);

export function selectBriefMail(input: BriefMailInput) {
  const { ownAddresses, messages, limit } = briefMailInputSchema.parse(input);
  const own = new Set(ownAddresses);
  const seen = new Set<string>();
  const candidates: {
    id: string;
    from: string;
    subject: string;
    snippet: string;
    source: "gmail";
    tainted: true;
  }[] = [];
  const skipped: { id: string; reason: BriefMailSkipReason }[] = [];

  for (const message of messages) {
    let reason: BriefMailSkipReason | null = null;
    const headers = message.headers.map(({ name, value }) => ({
      name: name.trim().toLowerCase(),
      value: value.trim().toLowerCase(),
    }));

    if (seen.has(message.id)) {
      reason = "duplicate";
    } else if (message.labelIds.some((label) => excludedLabels.has(label))) {
      reason = "excluded_label";
    } else if (own.has(message.from)) {
      reason = "own_message";
    } else if (
      headers.some(
        ({ name, value }) =>
          name === "auto-submitted" && value.split(";", 1)[0]?.trim() !== "no",
      )
    ) {
      reason = "automated";
    } else if (
      headers.some(
        ({ name, value }) =>
          ((name === "list-id" || name === "list-unsubscribe") &&
            value !== "") ||
          (name === "precedence" && ["bulk", "list", "junk"].includes(value)),
      )
    ) {
      reason = "mailing_list";
    } else if (!message.to.some((recipient) => own.has(recipient))) {
      reason = "not_direct";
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
      subject: message.subject.slice(0, 300),
      snippet: message.snippet.slice(0, 300),
      source: "gmail",
      tainted: true,
    });
  }

  return { candidates, skipped };
}
