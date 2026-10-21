import "server-only";
import { z } from "zod";
import { db } from "~/server/clients/db";
import { getComposioForUser } from "~/server/clients/composio";
import { createCatalogCache } from "~/server/clients/catalog-cache";
import { kindsForToolkit, TOOLKIT_NOTES } from "./kinds";
import type { InventoryAccount, InventoryOutput } from "./sources.schema";

// Catalog facts per toolkit (not per account): how many actions and triggers
// Composio lists, and which actions look like reads. Cached because the
// catalog is large and changes rarely.
const catalog = z.object({
  name: z.string(),
  toolsCount: z.number().int().nullable(),
  triggersCount: z.number().int().nullable(),
  readTools: z.array(z.string()),
  triggers: z.array(z.string()),
});
type Catalog = z.infer<typeof catalog>;

const emptyCatalog: Catalog = {
  name: "",
  toolsCount: null,
  triggersCount: null,
  readTools: [],
  triggers: [],
};

const catalogCache = createCatalogCache({
  name: "assistant-source-catalog",
  schema: catalog,
  ttlSeconds: 60 * 60,
  failureTtlSeconds: 5 * 60,
});

const READ_SLUG =
  /_(GET|LIST|FETCH|SEARCH|FIND|RETRIEVE|READ|LOOKUP|QUERY|DOWNLOAD|EXPORT|HISTORY)(_|$)/;
const MAX_LISTED = 40;

const toolkitShape = z.object({
  name: z.string().optional(),
  meta: z
    .object({
      toolsCount: z.number().int().optional(),
      triggersCount: z.number().int().optional(),
    })
    .optional(),
});
const toolShape = z.object({
  slug: z.string(),
  tags: z.array(z.string()).optional(),
  isDeprecated: z.boolean().optional(),
});
const triggerListShape = z.object({
  items: z.array(z.object({ slug: z.string() })).default([]),
});

type ComposioClient = Awaited<ReturnType<typeof getComposioForUser>>["client"];

async function loadCatalog(
  client: ComposioClient,
  slug: string,
): Promise<Catalog> {
  const [toolkit, tools, triggers] = await Promise.all([
    client.toolkits.get(slug),
    client.tools.getRawComposioTools({ toolkits: [slug], limit: 500 }),
    client.triggers
      .listTypes({ toolkits: [slug], limit: 100 })
      .catch(() => null),
  ]);
  const toolkitParsed = toolkitShape.safeParse(toolkit);
  const toolsParsed = z.array(toolShape).safeParse(tools);
  const triggersParsed = triggerListShape.safeParse(triggers ?? { items: [] });
  const readTools = toolsParsed.success
    ? toolsParsed.data
        .filter(
          (tool) =>
            !tool.isDeprecated &&
            (READ_SLUG.test(tool.slug) || tool.tags?.includes("readOnlyHint")),
        )
        .map((tool) => tool.slug)
        .sort()
    : [];
  return {
    name: toolkitParsed.success ? (toolkitParsed.data.name ?? "") : "",
    toolsCount: toolkitParsed.success
      ? (toolkitParsed.data.meta?.toolsCount ?? null)
      : null,
    triggersCount: toolkitParsed.success
      ? (toolkitParsed.data.meta?.triggersCount ?? null)
      : null,
    readTools: readTools.slice(0, MAX_LISTED),
    triggers: triggersParsed.success
      ? triggersParsed.data.items.map((item) => item.slug).slice(0, MAX_LISTED)
      : [],
  };
}

export async function getSourceInventory(
  userId: string,
): Promise<InventoryOutput> {
  const context = await getComposioForUser(userId);
  const [accounts, enabled] = await Promise.all([
    context.client.connectedAccounts.list({
      userIds: [context.composioUserId],
      limit: 100,
    }),
    db.assistantSource.findMany({
      where: { instanceId: context.instanceId },
      select: { id: true, connectedAccountId: true, kind: true, status: true },
    }),
  ]);

  const slugs = [
    ...new Set(accounts.items.map((item) => item.toolkit.slug.toLowerCase())),
  ];
  const catalogs = new Map<string, { value: Catalog; live: boolean }>();
  await Promise.all(
    slugs.map(async (slug) => {
      catalogs.set(
        slug,
        await catalogCache(
          slug,
          () => loadCatalog(context.client, slug),
          emptyCatalog,
        ),
      );
    }),
  );

  const result: InventoryAccount[] = accounts.items.map((account) => {
    const slug = account.toolkit.slug.toLowerCase();
    const loaded = catalogs.get(slug) ?? { value: emptyCatalog, live: false };
    const kinds = kindsForToolkit(slug).map((kind) => ({
      kind: kind.kind,
      label: kind.label,
      description: kind.description,
      bounds: kind.bounds,
      triggerSlugs: kind.triggerSlugs,
      enabledSourceId:
        enabled.find(
          (row) =>
            row.connectedAccountId === account.id &&
            row.kind === kind.kind &&
            row.status !== "disconnected",
        )?.id ?? null,
    }));
    const notes: string[] = [];
    if (TOOLKIT_NOTES[slug]) notes.push(TOOLKIT_NOTES[slug]);
    if (account.status !== "ACTIVE")
      notes.push(
        `Connection status is ${account.status}; reconnect it in Toolkits.`,
      );
    if (!loaded.live)
      notes.push(
        "The live Composio catalog could not be read; counts may be missing.",
      );
    return {
      connectedAccountId: account.id,
      toolkitSlug: slug,
      toolkitName: loaded.value.name || slug,
      accountStatus: account.status,
      support:
        kinds.length > 0
          ? "supported"
          : loaded.value.readTools.length > 0
            ? "limited"
            : "unavailable",
      kinds,
      catalog: {
        live: loaded.live,
        toolsCount: loaded.value.toolsCount,
        triggersCount: loaded.value.triggersCount,
        readTools: loaded.value.readTools,
        triggers: loaded.value.triggers,
      },
      notes,
    };
  });

  return {
    accounts: result.sort((a, b) => a.toolkitSlug.localeCompare(b.toolkitSlug)),
    // Composio change feeds need a webhook endpoint registered in the
    // Composio dashboard plus its signing secret; until that is configured
    // every source is polled.
    triggersWired: false,
    generatedAt: new Date().toISOString(),
  };
}
