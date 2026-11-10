import type { OfficeBot } from "./office-model";
import type { TeamGroup } from "./world-layout";

// Teams in the order they first appear, members by id: the server lists
// chats by last message and tasks by next run, and the map must not be
// rebuilt every time that order shuffles.
export function groupBots(
  bots: Pick<OfficeBot, "id" | "team" | "source" | "kind">[],
): TeamGroup[] {
  const groups = new Map<string, TeamGroup>();
  for (const bot of bots) {
    const group = groups.get(bot.team) ?? {
      team: bot.team,
      source: bot.source,
      members: [],
    };
    group.members.push({
      id: bot.id,
      kind:
        bot.kind === "schedule"
          ? "cabinet"
          : bot.kind === "source"
            ? "rack"
            : "desk",
    });
    groups.set(bot.team, group);
  }
  for (const group of groups.values()) {
    group.members.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  return [...groups.values()];
}
