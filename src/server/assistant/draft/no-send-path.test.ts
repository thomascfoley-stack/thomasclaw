import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { zodSchema, type Tool, type ToolSet } from "ai";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  assistantSessionConfig,
  guardAssistantTools,
  isAssistantAllowedSlug,
} from "../thread/policy";

// The Assistant's send boundary. Exactly one module may send mail: the
// user's own Send tap on a draft they previewed (`send/send-draft.ts`,
// reached only through `assistant.send.sendDraft`), and only with
// GMAIL_SEND_DRAFT. Every other Assistant file stays free of send slugs,
// and the agent can never send: the thread's tool guard blocks them all.
const sendSlugs = [
  "GMAIL_SEND_EMAIL",
  "GMAIL_SEND_DRAFT",
  "GMAIL_REPLY_TO_THREAD",
  "GMAIL_FORWARD_MESSAGE",
];
const SEND_SLUG = "GMAIL_SEND_DRAFT";
const SEND_MODULE = "src/server/assistant/send/send-draft.ts";
const SEND_MODULE_TEST = "src/server/assistant/send/send-draft.test.ts";
const SEND_PROCEDURE = "src/server/api/routers/assistant/send/sendDraft.ts";
const THIS_FILE = "src/server/assistant/draft/no-send-path.test.ts";

const isTest = (path: string) => /\.test\.tsx?$/.test(path);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(relative(process.cwd(), path));
    }
  }
  return out;
}

describe("Assistant send boundary", () => {
  const files = [
    "src/server/assistant",
    "src/server/api/routers/assistant",
    "src/app/(authenticated)/dashboard/assistant",
  ]
    .flatMap((root) => sourceFiles(join(process.cwd(), root)))
    .filter((file) => file !== THIS_FILE);

  it("names a send slug only in the one send module (and its test)", () => {
    expect(files.length).toBeGreaterThan(10);
    const offenders: string[] = [];
    const naming: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const slug of sendSlugs) {
        if (!text.includes(slug)) continue;
        if (slug === SEND_SLUG) naming.push(file);
        const allowed =
          slug === SEND_SLUG
            ? file === SEND_MODULE || file === SEND_MODULE_TEST
            : // Tests may name the other slugs only to prove they're blocked.
              isTest(file);
        if (!allowed) offenders.push(`${file}: ${slug}`);
      }
    }
    expect(offenders).toEqual([]);
    expect(naming.sort()).toEqual([SEND_MODULE, SEND_MODULE_TEST].sort());
  });

  it("reaches the send module only through the user's Send procedure", () => {
    const importers = sourceFiles(join(process.cwd(), "src"))
      .filter((file) => !isTest(file))
      .filter((file) =>
        /(?:from\s+|import\(\s*)["'][^"']*\/send-draft["']/.test(
          readFileSync(file, "utf8"),
        ),
      );
    expect(importers).toEqual([SEND_PROCEDURE]);
  });

  it("keeps every send slug blocked for the agent in the Assistant thread", async () => {
    for (const slug of sendSlugs) {
      expect(isAssistantAllowedSlug(slug), slug).toBe(false);
      expect(isAssistantAllowedSlug(slug.toLowerCase()), slug).toBe(false);
    }
    expect(
      assistantSessionConfig().tools.gmail.enable.filter((slug) =>
        sendSlugs.includes(slug),
      ),
    ).toEqual([]);

    const provider = vi.fn(async () => ({ successful: true }));
    const stub = (execute = vi.fn()): Tool => ({
      description: "synthetic",
      inputSchema: zodSchema(z.object({}).passthrough()),
      execute,
    });
    const tools: ToolSet = {
      COMPOSIO_MULTI_EXECUTE_TOOL: stub(provider),
      GMAIL_SEND_DRAFT: stub(),
      GMAIL_SEND_EMAIL: stub(),
    };
    const guarded = guardAssistantTools(tools);
    expect(Object.keys(guarded)).toEqual(["COMPOSIO_MULTI_EXECUTE_TOOL"]);
    const run = guarded.COMPOSIO_MULTI_EXECUTE_TOOL!.execute as (
      input: object,
      options: Parameters<NonNullable<Tool["execute"]>>[1],
    ) => Promise<object>;
    for (const slug of sendSlugs) {
      const result = await run(
        { tools: [{ tool_slug: slug, arguments: { draft_id: "r-1" } }] },
        { toolCallId: "call_1", messages: [] },
      );
      expect(result).toMatchObject({ successful: false, blocked: [slug] });
    }
    expect(provider).not.toHaveBeenCalled();
  });
});
