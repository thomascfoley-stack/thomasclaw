// What scripts/migrate-deploy.mjs says in the deploy log after the migrations.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres, type TestPostgres } from "../../../tests/db/postgres";

const SCRIPT = fileURLToPath(
  new URL("../../../scripts/migrate-deploy.mjs", import.meta.url),
);
let postgres: TestPostgres;
let bin: string;

beforeAll(async () => {
  postgres = await startPostgres();
  // In the place of `npx prisma migrate deploy`.
  bin = mkdtempSync(path.join(tmpdir(), "migrate-deploy-"));
  writeFileSync(path.join(bin, "npx"), "#!/bin/sh\nexit $MIGRATED\n", {
    mode: 0o755,
  });
}, 60_000);

afterAll(async () => {
  rmSync(bin, { recursive: true });
  await postgres.close();
});

const deploy = (url = postgres.url, migrated = "0") =>
  new Promise<{ code: number; log: string }>((done) => {
    execFile(
      process.execPath,
      [SCRIPT],
      {
        env: {
          NODE_ENV: "test",
          PATH: bin,
          DATABASE_URL: url,
          MIGRATED: migrated,
        },
      },
      (error, stdout, stderr) =>
        done({ code: Number(error?.code ?? 0), log: stdout + stderr }),
    );
  });

describe("the index for past chats", () => {
  it("isn't mentioned when it is there", async () => {
    expect(await deploy()).toEqual({ code: 0, log: "" });
  });

  it("is asked for in one line when it was left out, with what makes it", async () => {
    await postgres.exec('DROP INDEX "composio_claw_message_words_idx"');
    const { code, log } = await deploy();
    expect(code).toBe(0);
    expect(log.trim().split("\n")).toHaveLength(1);
    expect(log).toContain("past chats are not found");
    expect(log).not.toContain("DROP");
    const [create] = /CREATE INDEX CONCURRENTLY .*;/.exec(log)!;
    // Which PGlite can't do, for any index.
    await postgres.exec(create.replace(" CONCURRENTLY", ""));
    expect(await deploy()).toEqual({ code: 0, log: "" });
  });

  it("is made anew when making it by hand was cut off", async () => {
    await postgres.exec(
      "UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'composio_claw_message_words_idx'::regclass",
    );
    const { log } = await deploy();
    expect(log).toMatch(
      /by hand: DROP INDEX CONCURRENTLY "composio_claw_message_words_idx"; CREATE INDEX/,
    );
  });

  it("never fails a deploy, and isn't looked for after one that failed", async () => {
    const nowhere = "postgresql://a:b@127.0.0.1:1/none";
    const unsure = await deploy(nowhere);
    expect(unsure.code).toBe(0);
    expect(unsure.log).toContain("could not check");
    const failed = await deploy(nowhere, "1");
    expect(failed.code).toBe(1);
    expect(failed.log).not.toContain("past chats");
  });
});
