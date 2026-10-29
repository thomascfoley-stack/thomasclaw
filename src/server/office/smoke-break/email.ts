import moment from "moment-timezone";
import { z } from "zod";
import type { SmokeBreakIdea, SmokeBreakParticipant } from "./schema";

// The morning email: the top ideas from last night's smoke break, who
// proposed them and how they came about. Rendering is pure; sending goes
// through the user's own Gmail (Composio), so it arrives from them, to them.

export type SmokeBreakEmailInput = {
  ownerName: string;
  dayKey: string;
  timezone: string;
  mood: string;
  ideas: SmokeBreakIdea[];
  participants: SmokeBreakParticipant[];
  lineCount: number;
  officeUrl: string;
  // A space's night: the email goes to every member, from each one's own
  // Gmail, and every idea names an owner and what it drew on.
  space?: { name: string; members: string[] };
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderSmokeBreakEmail(input: SmokeBreakEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const day = moment.tz(input.dayKey, "YYYY-MM-DD", input.timezone);
  const dateLabel = day.isValid() ? day.format("ddd MMM D") : input.dayKey;
  const top = input.ideas[0]?.title ?? "the night's ideas";
  const heading = input.space
    ? `${input.space.name} smoke break`
    : "Smoke break";
  const subject = `${heading}, ${dateLabel}: ${top}`;
  const names = input.participants.map((p) => p.name).join(", ");

  const text = [
    `${heading}, ${dateLabel}`,
    `${input.mood}`,
    "",
    ...input.ideas.flatMap((idea, i) => [
      `${i + 1}. ${idea.title}`,
      `   ${idea.summary}`,
      `   Proposed by ${idea.proposedBy}${idea.backers.length ? `, backed by ${idea.backers.join(", ")}` : ""}.`,
      ...(idea.owner ? [`   Owner: ${idea.owner}`] : []),
      `   How it came about: ${idea.howItCameAbout}`,
      ...(idea.sources.length ? [`   Drew on: ${idea.sources.join("; ")}`] : []),
      ...(idea.pushback ? [`   Pushback: ${idea.pushback}`] : []),
      `   First step: ${idea.nextStep}`,
      "",
    ]),
    `Out at the dumpster: ${names}. ${input.lineCount} turns.${input.space ? ` Members: ${input.space.members.join(", ")}.` : ""}`,
    `Whole conversation: ${input.officeUrl}`,
  ].join("\n");

  const ideasHtml = input.ideas
    .map(
      (idea, i) => `
      <tr><td style="padding:0 0 22px 0">
        <div style="font-size:12px;color:#8a8499;letter-spacing:.08em;text-transform:uppercase">Idea ${i + 1}</div>
        <div style="font-size:18px;font-weight:700;color:#1d1626;margin:4px 0 6px">${escapeHtml(idea.title)}</div>
        <div style="font-size:15px;line-height:1.5;color:#2a2438">${escapeHtml(idea.summary)}</div>
        <div style="font-size:13px;line-height:1.5;color:#5a5470;margin-top:8px"><b style="color:#2a2438">Proposed by ${escapeHtml(idea.proposedBy)}</b>${idea.backers.length ? `, backed by ${escapeHtml(idea.backers.join(", "))}` : ""}.</div>
        ${idea.owner ? `<div style="font-size:13px;line-height:1.5;color:#5a5470;margin-top:4px"><b style="color:#2a2438">Owner:</b> ${escapeHtml(idea.owner)}</div>` : ""}
        <div style="font-size:13px;line-height:1.5;color:#5a5470;margin-top:4px"><b style="color:#2a2438">How it came about:</b> ${escapeHtml(idea.howItCameAbout)}</div>
        ${idea.sources.length ? `<div style="font-size:13px;line-height:1.5;color:#5a5470;margin-top:4px"><b style="color:#2a2438">Drew on:</b> ${escapeHtml(idea.sources.join("; "))}</div>` : ""}
        ${idea.pushback ? `<div style="font-size:13px;line-height:1.5;color:#5a5470;margin-top:4px"><b style="color:#2a2438">Pushback:</b> ${escapeHtml(idea.pushback)}</div>` : ""}
        <div style="font-size:13px;line-height:1.5;color:#1d1626;margin-top:8px;padding:8px 10px;background:#f3eefc;border-radius:8px"><b>First step:</b> ${escapeHtml(idea.nextStep)}</div>
      </td></tr>`,
    )
    .join("");

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f4fb;font-family:-apple-system,Segoe UI,Inter,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:28px 28px 20px">
    <tr><td style="padding-bottom:16px">
      <div style="font-size:12px;color:#8a8499;letter-spacing:.08em;text-transform:uppercase">Bot Office · ${escapeHtml(input.space ? `${input.space.name} space smoke break` : "4 AM smoke break")}</div>
      <div style="font-size:24px;font-weight:800;color:#1d1626;margin-top:4px">${escapeHtml(dateLabel)}</div>
      <div style="font-size:14px;line-height:1.5;color:#5a5470;margin-top:6px">${escapeHtml(input.mood)}</div>
    </td></tr>
    ${ideasHtml}
    <tr><td style="border-top:1px solid #ebe7f3;padding-top:14px;font-size:12px;line-height:1.5;color:#8a8499">
      Out at the dumpster: ${escapeHtml(names)}. ${input.lineCount} turns.${input.space ? ` Members: ${escapeHtml(input.space.members.join(", "))}.` : ""}<br>
      <a href="${escapeHtml(input.officeUrl)}" style="color:#7c5cff">Read the whole conversation in Bot Office</a>
    </td></tr>
  </table>
  </td></tr></table></body></html>`;

  return { subject, html, text };
}

export const sentMessage = z.object({
  id: z.string().optional(),
  threadId: z.string().optional(),
});
