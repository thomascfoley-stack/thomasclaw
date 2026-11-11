import { z } from "zod";

export const rejectInstructionProposalInput = z.object({
  id: z.string().min(1),
});

export type RejectInstructionProposalInput = z.infer<
  typeof rejectInstructionProposalInput
>;
