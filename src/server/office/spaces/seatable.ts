import type { OfficeBot } from "../office-bot.schema";

// Which bots may sit in a space. Pure, so the detail panel can show the
// rule and the server can enforce it from the same code. The user's own
// agents, the Assistant, synced sources and the house models never sit in
// a space: an agent is a private thread with its owner, the Assistant
// reads the owner's mail, a source is the owner's data, and the models are
// guests of every office. An agent's scheduled tasks can still be seated.

export const HEADLINE_MAX = 140;

const CHATS_TEAM = "Chats";
const ASSISTANT_TEAM = "Assistant";
const MODELS_TEAM = "House models";

export function canSeatBot(
  bot: Pick<OfficeBot, "id" | "kind" | "team">,
): { ok: true } | { ok: false; reason: string } {
  if (bot.kind === "source") {
    return { ok: false, reason: "Synced sources stay in your own office." };
  }
  if (bot.team === CHATS_TEAM || bot.id.startsWith("app:chat:")) {
    return {
      ok: false,
      reason: "Your agents and their threads stay in your own office.",
    };
  }
  if (bot.team === ASSISTANT_TEAM) {
    return { ok: false, reason: "The Assistant stays in your own office." };
  }
  if (bot.team === MODELS_TEAM || bot.id.startsWith("app:model:")) {
    return { ok: false, reason: "The house models are already everywhere." };
  }
  return { ok: true };
}
