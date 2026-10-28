import { z } from "zod";

export const matchCompanyListInput = z.object({
  // One company per line: a LinkedIn company URL, a domain or a name.
  text: z.string().trim().min(1, "Paste at least one company").max(50_000),
});

export type MatchCompanyListInput = z.infer<typeof matchCompanyListInput>;
