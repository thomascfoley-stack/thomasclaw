import "server-only";

import { z } from "zod";
import { getComposioForUser } from "~/server/clients/composio";
import { db } from "~/server/clients/db";
import {
  createSourceReader,
  SourceReadError,
} from "~/server/assistant/sources/composio-reader";
import { normalizeCompanyName } from "./linkedin";

// "Which of my Radar accounts are already in HubSpot?" (docs/radar-marks.md).
// Searches the user's own connected HubSpot (Composio, read-only slug) by
// company name and domain for the open accounts, newest activity first, and
// returns the matches for the user to confirm before anything is marked.

export const CRM_MATCH_SLUGS = ["HUBSPOT_SEARCH_COMPANIES"] as const;
const BUDGET_MS = 40_000;
const MAX_ACCOUNTS = 150;
// HubSpot's search allows five filter groups (OR) per request.
const GROUPS_PER_CALL = 5;

const hubspotCompanies = z.object({
  results: z
    .array(
      z
        .object({
          id: z.union([z.string(), z.number()]).transform(String),
          properties: z
            .object({
              name: z.string().nullish(),
              domain: z.string().nullish(),
            })
            .passthrough()
            .nullish(),
        })
        .nullable()
        .catch(null),
    )
    .nullish(),
});

export type CrmMatch = {
  companyId: string;
  name: string;
  tier: string | null;
  crmRef: string;
  crmName: string;
  matchedBy: "name" | "domain";
};

export type CrmMatchResult =
  | {
      status: "ok";
      checked: number;
      truncated: boolean;
      matches: CrmMatch[];
    }
  | { status: "not_connected" | "failed"; message: string };

function domainKey(d: string | null | undefined): string | null {
  const t = d
    ?.trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "");
  const host = t?.split(/[/?#]/)[0] ?? "";
  return host.includes(".") ? host : null;
}

type Group = {
  companyId: string;
  by: "name" | "domain";
  key: string;
  value: string;
};

export async function matchAccountsInHubspot(
  userId: string,
): Promise<CrmMatchResult> {
  let context: Awaited<ReturnType<typeof getComposioForUser>>;
  try {
    context = await getComposioForUser(userId);
  } catch {
    return {
      status: "not_connected",
      message: "Composio is not set up for your account.",
    };
  }
  const accounts = await context.client.connectedAccounts.list({
    userIds: [context.composioUserId],
    toolkitSlugs: ["hubspot"],
  });
  const account =
    accounts.items.find((a) => a.status === "ACTIVE") ?? accounts.items[0];
  if (!account) {
    return {
      status: "not_connected",
      message: "Connect HubSpot in Toolkits first.",
    };
  }
  const reader = createSourceReader({
    context,
    accountId: account.id,
    allowedSlugs: CRM_MATCH_SLUGS,
    deadlineAt: Date.now() + BUDGET_MS,
  });

  const companies = await db.radarCompany.findMany({
    where: { excludedAs: null, markedAs: null, tier: { not: null } },
    orderBy: [{ lastSignalAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
    take: MAX_ACCOUNTS,
    select: { id: true, name: true, tier: true, domain: true },
  });
  const byId = new Map(companies.map((c) => [c.id, c]));
  const groups: Group[] = companies.flatMap((c) => {
    const out: Group[] = [];
    const name = c.name.trim();
    const nameKey = normalizeCompanyName(name);
    if (name && nameKey)
      out.push({ companyId: c.id, by: "name", key: nameKey, value: name });
    const dom = domainKey(c.domain);
    if (dom) out.push({ companyId: c.id, by: "domain", key: dom, value: dom });
    return out;
  });

  const matches = new Map<string, CrmMatch>();
  let checkedGroups = 0;
  let truncated = false;
  for (let i = 0; i < groups.length; i += GROUPS_PER_CALL) {
    const batch = groups.slice(i, i + GROUPS_PER_CALL);
    let page: z.infer<typeof hubspotCompanies>;
    try {
      page = await reader.execute(
        "HUBSPOT_SEARCH_COMPANIES",
        {
          filterGroups: batch.map((g) => ({
            filters: [
              {
                propertyName: g.by === "name" ? "name" : "domain",
                operator: "EQ",
                value: g.value,
              },
            ],
          })),
          properties: ["name", "domain"],
          limit: 100,
        },
        hubspotCompanies,
      );
    } catch (error) {
      if (error instanceof SourceReadError && error.code === "deadline") {
        truncated = true;
        break;
      }
      if (checkedGroups === 0) {
        return {
          status: "failed",
          message:
            error instanceof Error
              ? error.message.slice(0, 200)
              : "HubSpot search failed",
        };
      }
      truncated = true;
      break;
    }
    checkedGroups += batch.length;
    for (const hit of page.results ?? []) {
      if (!hit) continue;
      const hsName = hit.properties?.name ?? "";
      const hsNameKey = normalizeCompanyName(hsName);
      const hsDomain = domainKey(hit.properties?.domain);
      for (const g of batch) {
        if (matches.has(g.companyId)) continue;
        const hitIt =
          g.by === "name"
            ? hsNameKey !== null && hsNameKey === g.key
            : hsDomain === g.key;
        if (!hitIt) continue;
        const c = byId.get(g.companyId);
        if (!c) continue;
        matches.set(g.companyId, {
          companyId: c.id,
          name: c.name,
          tier: c.tier,
          crmRef: `hubspot:${hit.id}`,
          crmName: hsName || (hsDomain ?? hit.id),
          matchedBy: g.by,
        });
      }
    }
  }
  const checkedIds = new Set(
    groups.slice(0, checkedGroups).map((g) => g.companyId),
  );
  return {
    status: "ok",
    checked: checkedIds.size,
    truncated,
    matches: [...matches.values()],
  };
}
