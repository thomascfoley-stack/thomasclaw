import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// The Assistant's prep, draft, send and memory capabilities are reachable
// only through its own gated tRPC procedures and page. No agent tool,
// chat/cron/telegram/voice route, MCP loader or other router may import
// those modules, so nothing can perform an Assistant write or send (or
// bypass its read bounds) from another path. The thread and sources modules (the
// Assistant thread's policy, the sources sweeper) integrate with the agent
// and cron by design and carry their own boundaries; they are not covered
// here.
const guarded = /server\/assistant\/(?:prep|draft|send|memory)(?:\/|["'])/;

const root = join(process.cwd(), "src");
const assistantRoots = [
  "src/server/assistant",
  "src/server/api/routers/assistant",
  "src/app/(authenticated)/dashboard/assistant",
].map((dir) => join(process.cwd(), dir));

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(path);
  }
  return out;
}

describe("Assistant capability boundary", () => {
  const outside = sourceFiles(root).filter(
    (file) => !assistantRoots.some((dir) => file.startsWith(dir)),
  );

  it("keeps the prep, draft, send and memory modules private to the Assistant", () => {
    const offenders: string[] = [];
    for (const file of outside) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(
        /from\s+["']~\/server\/assistant\/([^"']+)["']/g,
      )) {
        if (guarded.test(`server/assistant/${match[1]}"`)) {
          offenders.push(`${relative(process.cwd(), file)} -> ${match[1]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("mounts the Assistant router only at the tRPC root", () => {
    const importers = outside.filter((file) =>
      /from\s+["']\.?\.?\/?(?:~\/server\/api\/)?routers\/assistant["']/.test(
        readFileSync(file, "utf8"),
      ),
    );
    expect(importers.map((file) => relative(process.cwd(), file))).toEqual([
      "src/server/api/root.ts",
    ]);
  });

  it("keeps the agent runtime and its entry routes free of prep, draft, send, memory and router imports", () => {
    const runtime = [
      "src/server/api/routers/trustclaw/agent",
      "src/server/clients",
      "src/app/api",
    ].map((dir) => join(process.cwd(), dir));
    for (const file of sourceFiles(root).filter((f) =>
      runtime.some((dir) => f.startsWith(dir)),
    )) {
      const text = readFileSync(file, "utf8");
      expect(text, relative(process.cwd(), file)).not.toMatch(guarded);
      expect(text, relative(process.cwd(), file)).not.toMatch(
        /routers\/assistant/,
      );
    }
  });
});
