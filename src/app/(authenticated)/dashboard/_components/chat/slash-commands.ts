export type SlashCommand = {
  name: string;
  hint: string;
  text: string;
};

// Shortcuts that fill the composer with the start of a request the agent
// already knows how to carry out. The user finishes the sentence and sends.
export const SLASH_COMMANDS: SlashCommand[] = [
  {
    name: "schedule",
    hint: "Set up a recurring task",
    text: "Schedule a task: every ",
  },
  {
    name: "tasks",
    hint: "See, pause or delete scheduled tasks",
    text: "Show my scheduled tasks",
  },
  {
    name: "pause",
    hint: "Pause a scheduled task",
    text: "Pause my scheduled task that ",
  },
  {
    name: "remember",
    hint: "Save something to memory",
    text: "Remember this: ",
  },
  {
    name: "recall",
    hint: "Ask what is remembered",
    text: "What do you remember about ",
  },
  {
    name: "forget",
    hint: "Delete something from memory",
    text: "Forget what you remember about ",
  },
  {
    name: "learn",
    hint: "Add a page to your knowledge",
    text: "Add this page to my knowledge: ",
  },
  {
    name: "brief",
    hint: "Today's meetings and the mail that needs you",
    text: "Give me today's brief",
  },
  {
    name: "prep",
    hint: "Prepare for a meeting",
    text: "Prepare me for my meeting with ",
  },
  {
    name: "summarize",
    hint: "Sum up this chat",
    text: "Summarize this conversation so far",
  },
];

// The commands matching what's typed, or none once the text is no longer a
// bare "/word" (a path, a sentence starting with a slash).
export function matchSlashCommands(input: string): SlashCommand[] {
  if (!/^\/[a-z]*$/i.test(input)) return [];
  const query = input.slice(1).toLowerCase();
  return SLASH_COMMANDS.filter((command) => command.name.startsWith(query));
}
