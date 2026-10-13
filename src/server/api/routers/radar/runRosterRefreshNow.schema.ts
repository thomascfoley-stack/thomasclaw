import { z } from "zod";

export const runRosterRefreshNowInput = z.object({});

export type RunRosterRefreshNowInput = z.infer<typeof runRosterRefreshNowInput>;
