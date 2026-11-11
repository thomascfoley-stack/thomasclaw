import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// The approved-send boundary. Exactly one module in the send path may send
// mail: the user's own Send tap on a draft they previewed
// (`gmail-send/send-draft.ts`, reached only through `send.sendDraft`), and
// only with GMAIL_SEND_DRAFT. Every other file of the send path, its router
// and its UI stays free of send slugs. (The chat agent's own Composio tools
// are a separate path and are not covered here.)
const sendSlugs = [
  "GMAIL_SEND_EMAIL",
  "GMAIL_SEND_DRAFT",
  "GMAIL_REPLY_TO_THREAD",
  "GMAIL_FORWARD_MESSAGE",
];
const SEND_SLUG = "GMAIL_SEND_DRAFT";
const SEND_MODULE = "src/server/gmail-send/send-draft.ts";
const SEND_MODULE_TEST = "src/server/gmail-send/send-draft.test.ts";
const SEND_PROCEDURE = "src/server/api/routers/send/sendDraft.ts";
const THIS_FILE = "src/server/gmail-send/no-send-path.test.ts";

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

describe("approved send boundary", () => {
  const files = [
    "src/server/gmail-send",
    "src/server/api/routers/send",
    "src/app/(authenticated)/dashboard/_components/chat/assistant-message/send",
    "src/server/brief",
    "src/server/knowledge/sources",
    "src/server/api/routers/sources",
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
});
