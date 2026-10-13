import { type z } from "zod";
import { getSummaryInput } from "./getSummary.schema";

// Same filters as getSummary, so the tiles and the tables always agree.
export const getAccountsInput = getSummaryInput;

export type GetAccountsInput = z.infer<typeof getAccountsInput>;
