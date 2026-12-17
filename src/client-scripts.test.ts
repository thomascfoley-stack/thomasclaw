import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

// What the browser is sent: every "use client" file and all it imports. The
// server's settings stay out of it, their names included, so a page takes a
// public one from ~/env-public and never ~/env.

const read = (file: string) => readFileSync(file, "utf8");
const ENV = "src/env.ts";

// An import of types alone is gone from the scripts.
const IMPORT =
  /^\s*(?:import|export)\s+(?!type\s|\{(?:\s*type\s[^,}]+,?)+\s*\}\s*from)(?:[^;"'`]*?\sfrom\s+)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm;

function resolve(from: string, name: string): string | undefined {
  const path = name.startsWith("~/")
    ? join("src", name.slice(2))
    : name.startsWith(".")
      ? join(dirname(from), name)
      : null;
  if (path === null) return undefined;
  return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]
    .map((end) => path + end)
    .find((file) => existsSync(file) && statSync(file).isFile());
}

// Every file a page's scripts are made of, with the one that imports it.
function clientFiles(): Map<string, string | null> {
  const found = new Map<string, string | null>(
    readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
      .map((file) => join("src", file))
      .filter((file) => /^\s*["']use client["']/.test(read(file)))
      .map((file) => [file, null]),
  );
  for (const [file] of found) {
    for (const [, from, lazy] of read(file).matchAll(IMPORT)) {
      const next = resolve(file, (from ?? lazy)!);
      if (next && !found.has(next)) found.set(next, file);
    }
  }
  return found;
}

const files = clientFiles();

function path(file: string): string {
  const from = files.get(file);
  return from ? `${path(from)} > ${file}` : file;
}

it("never imports the server's settings", () => {
  expect(files.size).toBeGreaterThan(300);
  expect(files.has("src/env-public.ts")).toBe(true);
  expect(files.has(ENV) ? path(ENV) : null).toBeNull();
});

it("never names one", () => {
  // The build drops the two that are only for drawing pages on the server.
  const names = read(ENV).match(
    /(?<=process\.env\.)(?!NEXT_PUBLIC_|(?:NODE_ENV|VERCEL_URL|PORT)\b)[A-Z_]+/g,
  )!;
  expect(names).toContain("GOOGLE_CLIENT_SECRET");
  const named = new RegExp(`\\b(${names.join("|")})\\b`);
  const naming = [...files.keys()].filter(
    (file) =>
      file !== ENV &&
      named.test(read(file).replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, "")),
  );
  expect(naming).toEqual([]);
});
