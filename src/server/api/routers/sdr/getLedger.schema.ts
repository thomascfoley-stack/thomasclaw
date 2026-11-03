import { z } from "zod";
import { SDR_LEDGER_KINDS } from "~/server/sdr/types";

export const getLedgerInput = z.object({
  kind: z.enum(SDR_LEDGER_KINDS).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().max(64).nullish(),
});

export type GetLedgerInput = z.infer<typeof getLedgerInput>;
