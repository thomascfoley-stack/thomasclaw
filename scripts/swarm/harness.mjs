// One agent turn on a harness. Each session gets its own empty working
// directory and no write access, so a hundred of them cannot touch each
// other or the repo. Codex and Claude Code use whatever login or API key
// the machine already has.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function run(command, args, { cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out, err, timedOut });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: -1, out, err: String(error), timedOut });
    });
  });
}

const STUB_ENTITIES = ["PostgreSQL", "pgvector", "OpenAI", "Anthropic", "LangChain", "Neo4j", "Redis", "Kubernetes", "Apache 2.0", "AWS", "Snowflake", "Kafka"];

// A stand-in agent that spends no tokens: for load-testing the store path.
async function stub(prompt, index, item) {
  const pick = (n) => STUB_ENTITIES[(index * 7 + n * 3) % STUB_ENTITIES.length];
  await new Promise((resolve) => setTimeout(resolve, 150 + ((index * 53) % 500)));
  return [
    `${item} stores its data in ${pick(0)}.`,
    `${item} integrates with ${pick(1)} and ${pick(2)}.`,
    `${item} is licensed under ${pick(3)}.`,
  ].join("\n");
}

export async function runAgent({ harness, prompt, index, item, timeoutMs = 300000, model }) {
  const started = Date.now();
  if (harness === "stub") {
    return { ok: true, text: await stub(prompt, index, item), ms: Date.now() - started, error: null };
  }
  const cwd = mkdtempSync(join(tmpdir(), "hydra-swarm-"));
  try {
    if (harness === "codex") {
      const outFile = join(cwd, "answer.txt");
      const args = ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--ephemeral", "-o", outFile];
      if (model) args.push("-m", model);
      args.push(prompt);
      const result = await run("codex", args, { cwd, timeoutMs });
      const text = existsSync(outFile) ? readFileSync(outFile, "utf8").trim() : "";
      const ok = result.code === 0 && text.length > 0;
      return { ok, text, ms: Date.now() - started, error: ok ? null : result.timedOut ? "timed out" : (result.err || result.out).slice(-240) };
    }
    const args = ["-p", prompt, "--max-turns", "1"];
    if (model) args.push("--model", model);
    const result = await run("claude", args, { cwd, timeoutMs });
    const text = result.out.trim();
    const ok = result.code === 0 && text.length > 0;
    return { ok, text, ms: Date.now() - started, error: ok ? null : result.timedOut ? "timed out" : (result.err || result.out).slice(-240) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
