import { zodSchema } from "ai";
import type { Tool } from "ai";
import { requireCompanyMembership } from "~/server/office/spaces/company";
import { shareToSpace } from "~/server/office/spaces/items";
import { failureReason } from "./failure";
import {
  companyBrainShareSchema,
  type CompanyBrainShareInput,
} from "./company-brain-share.schema";

export type CompanyBrainShareResult =
  | { shared: true; title: string; space: string }
  | { shared: false; error: string };

// Adds something to the company brain, with the user named as the one who
// shared it. Only on the user's request: it is a write every employee's
// agent will read, so the space send check holds it like memory_save.
export function createCompanyBrainShareTool(user: {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
}): Tool<CompanyBrainShareInput, CompanyBrainShareResult> {
  return {
    description:
      "Share something with the whole company: it goes into the company brain, which every employee's agent reads, with the user named as the one who shared it. Only call this when the user's current message asks you to share or save something for the team or the company. Never share the user's private mail, calendar details or personal memories unless they asked for exactly that.",
    inputSchema: zodSchema(companyBrainShareSchema),
    execute: async ({ title, text }) => {
      try {
        const membership = await requireCompanyMembership(user);
        await shareToSpace({ membership, title, text });
        return { shared: true, title, space: membership.space.name };
      } catch (error) {
        console.error(
          "[company_brain_share] failed:",
          error instanceof Error ? error.message : "unknown error",
        );
        return {
          shared: false,
          error: failureReason(error, "That couldn't be shared just now."),
        };
      }
    },
  };
}
