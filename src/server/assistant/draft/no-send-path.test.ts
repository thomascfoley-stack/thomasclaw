import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Assistant-origin sends stay disabled: no source file in the Assistant
// module, its procedures or its page may name a Gmail slug that sends.
const sendSlugs = [
  "GMAIL_SEND_EMAIL",
  "GMAIL_SEND_DRAFT",
  "GMAIL_REPLY_TO_THREAD",
  "GMAIL_FORWARD_MESSAGE",
];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path));
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
      out.push(path);
    }
  }
  return out;
}

describe("Assistant send boundary", () => {
  it("has no code path that sends mail", () => {
    const roots = [
      "src/server/assistant",
      "src/server/api/routers/assistant",
      "src/app/(authenticated)/dashboard/assistant",
    ].map((root) => join(process.cwd(), root));
    const files = roots.flatMap(sourceFiles);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const slug of sendSlugs) expect(text, file).not.toContain(slug);
    }
  });
});
