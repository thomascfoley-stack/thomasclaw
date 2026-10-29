import type { OfficeBot } from "../office-bot.schema";

// Which bots may sit in a space. Pure, so the detail panel can show the
// rule and the server can enforce it from the same code. Chats, the
// Assistant, synced sources and the house models never sit in a space: a
// chat is a conversation, the Assistant reads the owner's mail, a source is
// the owner's data, and the models are residents of every office.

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
    return { ok: false, reason: "Chat threads can't be seated in a space." };
  }
  if (bot.team === ASSISTANT_TEAM) {
    return { ok: false, reason: "The Assistant stays in your own office." };
  }
  if (bot.team === MODELS_TEAM || bot.id.startsWith("app:model:")) {
    return { ok: false, reason: "The house models are already everywhere." };
  }
  return { ok: true };
}
