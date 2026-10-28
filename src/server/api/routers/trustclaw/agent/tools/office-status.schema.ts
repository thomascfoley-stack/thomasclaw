import { z } from "zod";
import { officeBotStatus } from "~/server/office/office-bot.schema";

export const officeStatusSchema = z.object({
  team: z
    .string()
    .optional()
    .describe(
      "Only this room, matched case-insensitively (e.g. 'HydraDB GTM', 'Scheduled tasks')",
    ),
  status: officeBotStatus
    .optional()
    .describe("Only bots in this status ('waiting' = waiting on the user)"),
  includeActivity: z
    .boolean()
    .default(false)
    .describe("Also return each bot's three most recent activity lines"),
});

export type OfficeStatusInput = z.infer<typeof officeStatusSchema>;
