import { z } from "zod";

// The smoke break (docs/bot-office.md): the agents' free time at the
// dumpster, a few rounds of pitching and arguing about the business, then
// a judge picks the top ideas for the morning email.

export const smokeBreakParticipant = z.object({
  id: z.string(),
  name: z.string(),
  team: z.string(),
  role: z.string().nullable(),
  // The model that speaks for this participant.
  voice: z.string(),
  // True when a model speaks as itself (DeepSeek, Claude, Kimi) rather than
  // voicing one of the office's bots.
  self: z.boolean(),
});
export type SmokeBreakParticipant = z.infer<typeof smokeBreakParticipant>;

export const smokeBreakLine = z.object({
  round: z.number().int().min(1).max(3),
  speakerId: z.string(),
  speaker: z.string(),
  text: z.string(),
  at: z.string(),
});
export type SmokeBreakLine = z.infer<typeof smokeBreakLine>;

export const smokeBreakIdea = z.object({
  title: z.string().min(1).max(120),
  summary: z.string().min(1).max(600),
  proposedBy: z.string().min(1).max(80),
  howItCameAbout: z.string().min(1).max(600),
  backers: z.array(z.string().max(80)).max(8).default([]),
  pushback: z.string().max(400).nullable().default(null),
  nextStep: z.string().min(1).max(300),
  // A space's night names which member should own the idea and what in
  // the space's memory it came from; the owner's night leaves them empty.
  owner: z.string().max(80).nullable().default(null),
  sources: z.array(z.string().max(160)).max(6).default([]),
});
export type SmokeBreakIdea = z.infer<typeof smokeBreakIdea>;

export const smokeBreakVerdict = z.object({
  ideas: z.array(smokeBreakIdea).min(1).max(3),
  // One line on the mood of the night, for the email's opener.
  mood: z.string().max(200),
});
export type SmokeBreakVerdict = z.infer<typeof smokeBreakVerdict>;

export const smokeBreakRounds = ["pitch", "argue", "pick"] as const;
