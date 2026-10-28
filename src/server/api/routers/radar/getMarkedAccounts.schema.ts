import { z } from "zod";
import { accountMarkSchema } from "./markAccounts.schema";

export const getMarkedAccountsInput = z.object({
  mark: accountMarkSchema.optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(500).default(200),
});

export type GetMarkedAccountsInput = z.infer<typeof getMarkedAccountsInput>;
