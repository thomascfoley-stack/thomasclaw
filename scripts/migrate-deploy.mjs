// Runs `prisma migrate deploy` over the DIRECT (unpooled) connection when one
// is configured. Pooled endpoints (Neon pgbouncer - the conventional
// DATABASE_URL on Vercel) cannot run migrations; use the unpooled URL.
// The Vercel-Neon integration injects this as DATABASE_URL_UNPOOLED (and
// POSTGRES_URL_NON_POOLING); a hand-set DIRECT_DATABASE_URL wins if present.
import { spawnSync } from "node:child_process";
import pg from "pg";

// Preview builds would otherwise migrate whatever database the Preview env
// points at (the live Neon DB unless per-preview branching is set up).
if (
  process.env.VERCEL_ENV === "preview" &&
  process.env.RUN_MIGRATIONS !== "true"
) {
  console.log(
    "migrate-deploy: skipped on a preview build (set RUN_MIGRATIONS=true in the Preview env when it uses a Neon branch per preview)",
  );
  process.exit(0);
}

const url =
  process.env.DIRECT_DATABASE_URL ??
  process.env.DATABASE_URL_UNPOOLED ??
  process.env.POSTGRES_URL_NON_POOLING ??
  process.env.DATABASE_URL;
if (!url) {
  console.error("migrate-deploy: no DATABASE_URL/DIRECT_DATABASE_URL set");
  process.exit(1);
}
const res = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: url },
});
if (res.status !== 0) {
  console.error(
    "migrate-deploy: if a migration failed (P3018, P3009), it was undone, but holds up every deploy until you run `npx prisma migrate resolve --rolled-back <its name>` against this database. After a lock timeout nothing needs fixing: run that and deploy again.",
  );
}
if (res.status === 0) await checkPastChatsIndex();
process.exit(res.status ?? 1);

// Migration 20261217090000_message_search leaves this index out rather than hold
// up a large table, and Prisma doesn't show what Postgres says about it then.
async function checkPastChatsIndex() {
  const name = "composio_claw_message_words_idx";
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  // A lost connection must not fail a deploy that worked.
  client.on("error", () => {});
  try {
    await client.connect();
    const { rows } = await client.query(
      "SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass($1)",
      [name],
    );
    if (rows[0]?.indisvalid) return;
    console.warn(
      `migrate-deploy: past chats are not found, because their index is missing. Run this against the database by hand: ${rows[0] ? `DROP INDEX CONCURRENTLY "${name}"; ` : ""}CREATE INDEX CONCURRENTLY "${name}" ON "composio_claw_message" USING gin ("composio_claw_message_words"("instanceId", "content")) WITH (fastupdate = off) WHERE "messageType" = 'regular' AND NOT "memoryOff";`,
    );
  } catch (error) {
    console.warn(
      `migrate-deploy: could not check that the index ${name} is there: ${error instanceof Error ? error.message : error}`,
    );
  } finally {
    await client.end().catch(() => {});
  }
}
