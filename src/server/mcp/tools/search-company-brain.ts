import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { companyName } from "~/server/company/access";
import { requireCompanyMembership } from "~/server/office/spaces/company";
import { searchSpace } from "~/server/office/spaces/search";
import type { McpPrincipal } from "../principal";
import { searchCompanyBrainShape } from "./search-company-brain.schema";
import { HIT_TEXT_MAX, clip, errorResult, jsonResult } from "./tool-result";

// Read-only search of the company brain, registered only for employees
// (isCompanyMember). Membership is re-resolved per call through the space
// rules, so a former employee's token can't reach it.
export function registerSearchCompanyBrainTool(
  server: McpServer,
  principal: McpPrincipal,
): void {
  const company = companyName();
  server.registerTool(
    "search_company_brain",
    {
      title: `Search the ${company} company brain`,
      description: `Search what ${company} employees shared to the company brain (notes, shared memories and chat answers, shared Slack, meeting and CRM sources). Read-only. Each passage says who shared it.`,
      inputSchema: searchCompanyBrainShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => {
      try {
        const membership = await requireCompanyMembership({
          id: principal.userId,
          email: principal.email,
          emailVerified: principal.emailVerified,
          name: principal.name,
        });
        const hits = await searchSpace({
          membership,
          query: input.query,
          maxResults: input.limit ?? 8,
        });
        return jsonResult({
          found: hits.length,
          results: hits.map((h) => ({
            title: h.title,
            shared_by: h.from.owner,
            kind: h.from.kind,
            via: h.from.via,
            at: h.at,
            relevance: h.relevance,
            text: clip(h.text, HIT_TEXT_MAX),
          })),
        });
      } catch (error) {
        return errorResult(
          `Company brain search failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    },
  );
}
