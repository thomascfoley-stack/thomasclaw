// Competitor Deal Radar: live smoke test against real LinkedIn data (Apify)
// with a LOCAL database only. A dev tool, not shipped.
//
// What it does, using the real radar modules in polling mode (no Apify
// webhooks: NEXT_PUBLIC_APP_URL is forced to a loopback URL) and with
// Slack in dry-run (Block Kit payloads are printed instead of sent):
//   1. roster refresh for ONE competitor (Pinecone), capped at 8 people;
//   2. activity scan for at most 4 active reps (maxItems 10, postedLimit
//      month): polls Apify until done, ingests, enriches new authors (cap 15),
//      tiers and "publishes" (dry-run). Reps beyond the first 4 (by the
//      planner's priority) are removed with the real manual "Remove" action;
//   3. a second activity scan straight after: no action may be stored twice,
//      and anything inserted must be an item id scan #1 never returned (the
//      edge of the newest-maxItems window can shift, or new activity);
//   4. a compact report (reps, signals counted vs excluded, companies by tier,
//      Slack payload preview). Names print to the terminal only.
//
// Usage (local Prisma Postgres, e.g. `npx prisma dev --name radar-smoke`):
//   APIFY_TOKEN=... \
//   DATABASE_URL='postgres://postgres:postgres@localhost:51214/template1?sslmode=disable' \
//   NODE_ENV=test BETTER_AUTH_SECRET=dev CRON_SECRET=dev \
//   pnpm exec tsx --conditions=react-server scripts/radar-smoke.ts [--keep|--resume]
//
// Safety: refuses any DATABASE_URL whose host is not localhost/127.0.0.1/::1.
// By default it TRUNCATES the radar_* tables of that local database first
// (--keep skips this; --resume keeps the data and runs only the dedupe scan,
// e.g. to re-check a fix cheaply). A full run costs about $0.25 of Apify
// credit, --resume about $0.15; the script stops before the second scan if the
// first part already cost > $0.40. Profile-scraper batches are capped at 10
// URLs because the free plan returns an error row for larger runs.

import type { SlackMessage } from "~/server/clients/radar-slack";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const COMPETITOR_SLUG = "pinecone";
const ROSTER_CAP = { roster_sales: 5, roster_leaders: 3 } as const;
const MAX_REPS = 4;
const ENRICH_CAP = 15;
const SPEND_STOP_USD = 0.4;
const SCAN_TIMEOUT_MS = 25 * 60_000;
const TICK_EVERY_MS = 20_000;
const ACTOR_EMAIL = "radar-smoke@localhost";

function print(line = ""): void {
  process.stdout.write(`${line}\n`);
}

function fail(message: string): never {
  process.stderr.write(`radar-smoke: ${message}\n`);
  process.exit(1);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clip(s: string | null | undefined, n: number): string {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

// ---- guards (before any module that reads the environment is loaded) ----

const rawUrl = process.env.DATABASE_URL;
if (!rawUrl) fail("DATABASE_URL is not set.");
let dbHost: string;
try {
  dbHost = new URL(rawUrl).hostname;
} catch {
  fail("DATABASE_URL is not a valid URL.");
}
if (!LOCAL_HOSTS.has(dbHost)) {
  fail(`refusing to run against a non-local database host (${dbHost}).`);
}
if (!process.env.APIFY_TOKEN) fail("APIFY_TOKEN is not set.");
// Polling mode: NEXT_PUBLIC_APP_URL is required by src/env.ts; a loopback URL
// on the discard port turns Apify webhooks off (not public https) and makes
// every tick self-dispatch fail fast, so finalize publishes inline. No QStash.
process.env.NEXT_PUBLIC_APP_URL = "http://127.0.0.1:9";
delete process.env.QSTASH_TOKEN;
// --resume: keep the data of an earlier run and only run the dedupe scan
// (cheap re-check after a fix). --keep: do not truncate, run everything.
const resume = process.argv.includes("--resume");
const keep = resume || process.argv.includes("--keep");

const { db } = await import("~/server/clients/db");
const { setRadarSlackDryRun } = await import("~/server/clients/radar-slack");
const { getActorRun } = await import("~/server/clients/apify");
const { RADAR_COMPETITORS } = await import("~/server/radar/config");
const { planRosterRuns, compareRepPriority } =
  await import("~/server/radar/plan");
const { createRunRows, startPendingRuns } = await import("~/server/radar/runs");
const { invocationDeadline } = await import("~/server/radar/runtime");
const { startActivityScan } = await import("~/server/radar/scan");
const { seedCompetitors } = await import("~/server/radar/competitors");
const { applyManualRepAction } = await import("~/server/radar/rep-actions");
const { getRadarSettings } = await import("~/server/radar/settings");
const { runRadarTick } = await import("~/server/radar/tick");
const { ACTIVE_SCAN_STATUSES, trackedRoleSchema } =
  await import("~/server/radar/types");

// ---- Slack dry-run ----

const slackLog: Array<{ phase: string; message: SlackMessage }> = [];
let phase = "setup";
setRadarSlackDryRun((sender, m) => {
  slackLog.push({ phase, message: m });
  print(
    `  [slack dry-run] -> ${sender.channelId}: ${m.blocks.length} blocks, "${clip(m.fallbackText, 90)}"`,
  );
});

// ---- helpers ----

const RADAR_TABLES = [
  "radar_signal",
  "radar_apify_run",
  "radar_scan",
  "radar_rep_event",
  "radar_rep_monitor",
  "radar_rep",
  "radar_person",
  "radar_company",
  "radar_competitor",
  "radar_settings",
];

async function resetRadarTables(): Promise<void> {
  const list = RADAR_TABLES.map((t) => `"${t}"`).join(", ");
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${list} CASCADE`);
}

async function scanCostUsd(): Promise<number> {
  const agg = await db.radarScan.aggregate({ _sum: { costUsd: true } });
  return agg._sum.costUsd ?? 0;
}

const ACTIVE: readonly string[] = ACTIVE_SCAN_STATUSES;

// Drives one scan to a terminal status the way production does without
// webhooks: start pending runs, then the tick (Sync now: pollAll) until done.
async function drive(scanId: string, label: string): Promise<string> {
  const t0 = Date.now();
  await startPendingRuns(scanId, { deadlineAt: invocationDeadline(t0) });
  for (;;) {
    const scan = await db.radarScan.findUniqueOrThrow({
      where: { id: scanId },
      select: { status: true },
    });
    if (!ACTIVE.includes(scan.status)) {
      print(
        `  ${label}: ${scan.status} after ${Math.round((Date.now() - t0) / 1000)} s`,
      );
      return scan.status;
    }
    if (Date.now() - t0 > SCAN_TIMEOUT_MS) {
      fail(`${label} did not finish within ${SCAN_TIMEOUT_MS / 60_000} min`);
    }
    await sleep(TICK_EVERY_MS);
    const runs = await db.radarApifyRun.findMany({
      where: { scanId },
      orderBy: [{ purpose: "asc" }, { batchNo: "asc" }],
      select: { purpose: true, status: true, apifyRunId: true },
    });
    const live: string[] = [];
    for (const r of runs) {
      let apify = "-";
      if (r.apifyRunId && (r.status === "running" || r.status === "starting")) {
        apify = (await getActorRun(r.apifyRunId)).status;
      }
      live.push(`${r.purpose}:${r.status}${apify === "-" ? "" : `/${apify}`}`);
    }
    print(
      `  ${label} [${scan.status}] ${Math.round((Date.now() - t0) / 1000)} s  ${live.join("  ")}`,
    );
    const report = await runRadarTick({
      source: "sync",
      pollAll: true,
      deadlineAt: invocationDeadline(Date.now()),
    });
    if (report.processedRuns + report.failedRuns + report.startedRuns > 0) {
      print(
        `    tick: polled ${report.polledRuns}, processed ${report.processedRuns}, failed ${report.failedRuns}, started ${report.startedRuns}, published ${report.published}`,
      );
    }
  }
}

// ---- 1. roster refresh (one competitor, capped) ----

async function rosterRefresh(): Promise<string> {
  const competitor = RADAR_COMPETITORS.find((c) => c.slug === COMPETITOR_SLUG);
  if (!competitor) fail(`competitor ${COMPETITOR_SLUG} is not in config`);
  const now = new Date();
  const planned = planRosterRuns([{ id: competitor.slug, linkedinUrl: competitor.linkedinUrl }]).flatMap((run) => {
    const cap =
      run.purpose === "roster_sales" || run.purpose === "roster_leaders"
        ? ROSTER_CAP[run.purpose]
        : null;
    if (cap === null) return [];
    return [
      {
        ...run,
        input: { ...run.input, maxItems: cap },
        maxItems: cap,
        maxChargeUsd: 0.1,
      },
    ];
  });
  // Same insert as startRosterScan (scan + run rows in one transaction),
  // scoped to one competitor with capped queries.
  const scanId = await db.$transaction(async (tx) => {
    const scan = await tx.radarScan.create({
      data: {
        kind: "roster",
        trigger: "manual",
        slotKey: `roster:manual:${now.toISOString()}`,
        requestedBy: ACTOR_EMAIL,
        startedAt: now,
        statusChangedAt: now,
        status: "starting",
      },
      select: { id: true },
    });
    await createRunRows(tx, scan.id, planned);
    return scan.id;
  });
  print(
    `roster scan ${scanId}: ${planned.map((r) => `${r.purpose}(max ${r.maxItems})`).join(", ")}`,
  );
  await drive(scanId, "roster");
  return scanId;
}

// ---- 2. cap the monitored reps with the real manual Remove ----

async function capReps(): Promise<void> {
  const reps = await db.radarRep.findMany({
    where: { status: "active" },
    select: {
      id: true,
      linkedinUrl: true,
      role: true,
      pinned: true,
      lastSignalAt: true,
    },
  });
  const ordered = reps
    .map((r) => {
      const role = trackedRoleSchema.safeParse(r.role);
      return {
        id: r.id,
        linkedinUrl: r.linkedinUrl,
        role: role.success ? role.data : null,
        pinned: r.pinned,
        lastSignalAt: r.lastSignalAt,
        monitors: {},
      };
    })
    .sort(compareRepPriority);
  for (const rep of ordered.slice(MAX_REPS)) {
    const res = await applyManualRepAction(
      { kind: "exclude", repId: rep.id, reason: "smoke test: 4-rep cap" },
      ACTOR_EMAIL,
    );
    if (!res.ok) print(`  remove ${rep.id} failed: ${res.message}`);
  }
  print(
    `monitoring ${Math.min(MAX_REPS, ordered.length)} of ${ordered.length} active reps (rest removed manually)`,
  );
}

// ---- 3. activity scans ----

async function activityScan(label: string): Promise<string | null> {
  // Manual scans are rate limited (30 min); move recent scans back in time so
  // the next one can run straight away. Local database only.
  const recent = new Date(Date.now() - 31 * 60_000);
  await db.radarScan.updateMany({
    where: { kind: "activity", startedAt: { gt: recent } },
    data: { startedAt: recent },
  });
  const started = await startActivityScan({
    trigger: "manual",
    requestedBy: ACTOR_EMAIL,
  });
  if (started.status !== "started") {
    print(`${label}: skipped (${started.reason}) ${started.message}`);
    return null;
  }
  print(`${label} ${started.scanId}: ${started.runsPlanned} runs planned`);
  await drive(started.scanId, label);
  return started.scanId;
}

// ---- report ----

function countBy<T>(rows: readonly T[], key: (r: T) => string): string {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
}

async function reportScan(scanId: string, label: string): Promise<void> {
  const s = await db.radarScan.findUniqueOrThrow({ where: { id: scanId } });
  const published = await db.radarSignal.count({
    where: { firstSeenScanId: scanId, publishedAt: { not: null } },
  });
  print(
    `${label}: status=${s.status} runs=${s.runsTotal} failed=${s.runsFailed} items=${s.itemsFetched} inserted=${s.signalsInserted} baseline=${s.baselineSignals} ready=${s.signalsReady} excluded=${s.signalsExcluded} enriched=${s.personsEnriched} published=${published} cost=$${s.costUsd.toFixed(3)}${s.error ? ` error=${s.error}` : ""}`,
  );
}

async function finalReport(): Promise<void> {
  print("\n================ REPORT ================");
  const reps = await db.radarRep.findMany({
    orderBy: [{ status: "asc" }, { role: "asc" }],
    select: {
      name: true,
      title: true,
      role: true,
      status: true,
      isCeo: true,
      pinned: true,
    },
  });
  print(`\nReps (${reps.length}): ${countBy(reps, (r) => r.status)}`);
  print(`  by role: ${countBy(reps, (r) => r.role ?? "none")}`);
  for (const r of reps) {
    print(
      `  - [${r.status}] ${r.role ?? "-"}${r.isCeo ? " (CEO)" : ""}${r.pinned ? " pinned" : ""}: ${r.name} | ${clip(r.title, 60)}`,
    );
  }
  const events = await db.radarRepEvent.findMany({
    select: { type: true, source: true },
  });
  print(`  rep events: ${countBy(events, (e) => `${e.type}/${e.source}`)}`);

  const signals = await db.radarSignal.findMany({
    orderBy: { actedAt: "desc" },
    select: {
      kind: true,
      status: true,
      excludedReason: true,
      isBaseline: true,
      authorType: true,
      authorName: true,
      authorHeadline: true,
      actedAt: true,
      publishedAt: true,
      rep: { select: { name: true } },
      company: { select: { name: true } },
      author: {
        select: {
          title: true,
          companyName: true,
          isTechnical: true,
          isIcpBuyer: true,
          personaReason: true,
          enrichStatus: true,
        },
      },
    },
  });
  print(`\nSignals (${signals.length}): ${countBy(signals, (s) => s.status)}`);
  print(`  by kind: ${countBy(signals, (s) => s.kind)}`);
  print(
    `  excluded by reason: ${countBy(
      signals.filter((s) => s.status === "excluded"),
      (s) => s.excludedReason ?? "none",
    )}`,
  );
  print(
    `  baseline=${signals.filter((s) => s.isBaseline).length} published=${signals.filter((s) => s.publishedAt).length}`,
  );
  for (const s of signals) {
    const who =
      s.authorType === "company"
        ? `[company] ${s.authorName ?? "?"}`
        : `${s.authorName ?? "?"} (${clip(s.author?.title ?? s.authorHeadline, 50)} @ ${s.author?.companyName ?? "?"})`;
    const persona = s.author
      ? ` tech=${s.author.isTechnical ? "y" : "n"} icp=${s.author.isIcpBuyer ? "y" : "n"} ${s.author.personaReason ?? ""} enrich=${s.author.enrichStatus}`
      : "";
    print(
      `  - ${s.actedAt.toISOString().slice(0, 10)} ${s.kind} ${s.rep.name} -> ${who} => ${s.status}${s.excludedReason ? `:${s.excludedReason}` : ""}${s.company ? ` [${s.company.name}]` : ""}${persona}`,
    );
  }

  const persons = await db.radarPerson.findMany({
    select: { enrichStatus: true, isTechnical: true, isIcpBuyer: true },
  });
  print(
    `\nAuthors (${persons.length}): enrich ${countBy(persons, (p) => p.enrichStatus)}; technical=${persons.filter((p) => p.isTechnical).length} icpBuyer=${persons.filter((p) => p.isIcpBuyer).length}`,
  );

  const companies = await db.radarCompany.findMany({
    where: { OR: [{ tier: { not: null } }, { excludedAs: { not: null } }] },
    orderBy: [{ tier: "asc" }, { name: "asc" }],
    select: {
      name: true,
      tier: true,
      tierReason: true,
      excludedAs: true,
      signals30d: true,
      people30d: true,
      competitors30d: true,
      alertedTier: true,
    },
  });
  print(
    `\nCompanies (${companies.length}): ${countBy(companies, (c) => c.tier ?? `excluded:${c.excludedAs ?? "?"}`)}`,
  );
  for (const c of companies) {
    print(
      `  - ${c.tier ?? `excluded:${c.excludedAs}`} ${c.name}: ${c.signals30d} signals, ${c.people30d} people, ${c.competitors30d.join("/") || "-"}${c.alertedTier ? ` alerted=${c.alertedTier}` : ""}${c.tierReason ? ` (${clip(c.tierReason, 70)})` : ""}`,
    );
  }

  print(`\nSlack dry-run messages: ${slackLog.length}`);
  for (const { phase: p, message } of slackLog) {
    print(`\n--- [${p}] ${message.blocks.length} blocks ---`);
    print(JSON.stringify(message, null, 1));
  }
  print(
    `\nTotal Apify cost (radar_scan.costUsd): $${(await scanCostUsd()).toFixed(3)}`,
  );
}

// ---- main ----

async function main(): Promise<number> {
  if (!keep) await resetRadarTables();
  await getRadarSettings();
  await db.radarSettings.update({
    where: { id: "singleton" },
    data: {
      slackSenderUserId: "radar-smoke-dry-run",
      slackSenderEmail: ACTOR_EMAIL,
      slackSenderSetAt: new Date(),
      activityMaxItemsPerProfile: 10,
      enrichMaxPersonsPerScan: ENRICH_CAP,
      scanBudgetUsd: 1,
    },
  });
  await seedCompetitors();
  const costBefore = await scanCostUsd();

  if (!resume) {
    phase = "roster";
    print("\n== 1. roster refresh ==");
    await reportScan(await rosterRefresh(), "roster");
    await capReps();

    phase = "scan1";
    print("\n== 2. activity scan #1 ==");
    const scan1 = await activityScan("scan1");
    if (!scan1) return 1;
    await reportScan(scan1, "scan1");

    const spent = (await scanCostUsd()) - costBefore;
    if (spent > SPEND_STOP_USD) {
      print(
        `spend $${spent.toFixed(3)} > $${SPEND_STOP_USD}: skipping scan #2`,
      );
      await finalReport();
      return 1;
    }
  }

  phase = "scan2";
  print("\n== 3. activity scan #2 (dedupe) ==");
  const before = slackLog.length;
  const scan2 = await activityScan("scan2");
  if (!scan2) return 1;
  await reportScan(scan2, "scan2");
  const s2 = await db.radarScan.findUniqueOrThrow({
    where: { id: scan2 },
    select: { signalsInserted: true, itemsFetched: true },
  });
  const published2 = await db.radarSignal.count({
    where: { firstSeenScanId: scan2, publishedAt: { not: null } },
  });
  const fresh = await db.radarSignal.findMany({
    where: { firstSeenScanId: scan2 },
    select: {
      kind: true,
      actedAt: true,
      status: true,
      isBaseline: true,
      reactionTarget: true,
      publishedAt: true,
    },
  });
  // The unique (repId, kind, externalId) index makes exact re-inserts
  // impossible; what can still go wrong is the SAME action coming back under
  // a different item id. Look for that explicitly.
  const all = await db.radarSignal.findMany({
    select: {
      repId: true,
      kind: true,
      postId: true,
      reactionTarget: true,
      actedAt: true,
    },
  });
  const seen = new Map<string, number>();
  for (const a of all) {
    const k = `${a.repId}|${a.kind}|${a.postId}|${a.reactionTarget}|${a.actedAt.toISOString()}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  const sameActionTwice = [...seen.values()].filter((n) => n > 1).length;
  let code = 0;
  if (sameActionTwice > 0) {
    print(
      `DEDUPE FAILED: ${sameActionTwice} actions stored twice under different item ids`,
    );
    code = 1;
  } else if (s2.signalsInserted === 0 && published2 === 0) {
    print("DEDUPE OK: scan #2 inserted 0 signals and published 0.");
  } else {
    // Items scan #1 never returned: the actors return the newest maxItems per
    // profile, so the edge of that window can shift between runs, or there is
    // genuinely new activity. They are new signals by definition (override 4).
    print(
      `DEDUPE OK (no re-inserts): scan #2 fetched ${s2.itemsFetched} items and inserted ${s2.signalsInserted} never-seen item ids (window edge or new activity), published ${published2}:`,
    );
    for (const f of fresh) {
      print(
        `  - ${f.kind}${f.reactionTarget ? `/${f.reactionTarget}` : ""} acted ${f.actedAt.toISOString()} ${f.status}${f.isBaseline ? " baseline" : ""}${f.publishedAt ? " published" : ""}`,
      );
    }
  }
  print(`slack messages during scan #2: ${slackLog.length - before}`);

  await finalReport();
  return code;
}

let exitCode = 1;
try {
  exitCode = await main();
} catch (error) {
  process.stderr.write(
    `radar-smoke failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
} finally {
  setRadarSlackDryRun(null);
  await db.$disconnect();
}
process.exit(exitCode);
