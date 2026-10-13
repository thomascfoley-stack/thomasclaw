// Drives activity scans end to end over the in-memory db and the simulated
// Apify (testing/harness.ts), the way production does: start -> start runs
// -> webhook -> process -> advance (enrichment, CEO lead dig, dig
// enrichment) -> finalize -> publish. Test files still declare their own
// vi.mock calls (see harness.ts); this module only uses the mocked modules.
import { expect } from "vitest";
import { RADAR_CEO_LEADS } from "../config";
import { handleApifyWebhook, processApifyRun, startPendingRuns } from "../runs";
import { startActivityScan } from "../scan";
import type { JsonValue } from "../types";
import { fakeDb, type FakeRow } from "./fake-db";
import { pad, profileItem, str } from "./fixtures";
import { apifySim, deadline } from "./harness";

type Kind = "reactions" | "comments";

// What the simulated actors return: regular activity runs, CEO lead dig runs
// (input.postedLimit === RADAR_CEO_LEADS.digPostedLimit) and profile-scraper
// runs (input.urls), keyed by the URL in the input.
export class ApifyWorld {
  private activity = new Map<string, JsonValue[]>();
  private profiles = new Map<string, JsonValue>();

  private key(profile: string, kind: Kind, dig: boolean): string {
    return `${dig ? "dig" : "run"}|${kind}|${profile}`;
  }

  setActivity(
    profile: string,
    kind: Kind,
    items: JsonValue[],
    o: { dig?: boolean } = {},
  ): void {
    this.activity.set(this.key(profile, kind, o.dig ?? false), items);
  }

  // A person author (fixtures.personAuthor(n, ...)) who works at a company.
  setPerson(
    n: number,
    o: {
      title: string;
      companyName: string;
      companySlug: string;
      location?: string;
    },
  ): void {
    const slug = `author-example-${pad(n)}`;
    const url = `https://www.linkedin.com/in/${slug}`;
    this.profiles.set(
      url,
      profileItem({
        id: `ACoAAExampleAuthor${pad(n)}`,
        slug,
        originalQuery: url,
        title: o.title,
        companyName: o.companyName,
        companySlug: o.companySlug,
        location: o.location,
      }),
    );
  }

  itemsFor(run: {
    actorName: string;
    input: Record<string, JsonValue>;
  }): JsonValue[] {
    const urls = run.input.urls;
    if (Array.isArray(urls)) {
      return urls.flatMap((u) => {
        const item = typeof u === "string" ? this.profiles.get(u) : undefined;
        return item ? [item] : [];
      });
    }
    const profiles = run.input.profiles;
    if (!Array.isArray(profiles)) return [];
    const kind: Kind = run.actorName.includes("reactions")
      ? "reactions"
      : "comments";
    const dig = run.input.postedLimit === RADAR_CEO_LEADS.digPostedLimit;
    return profiles.flatMap((p) =>
      typeof p === "string"
        ? (this.activity.get(this.key(p, kind, dig)) ?? [])
        : [],
    );
  }
}

export function runsOf(scanId: string): FakeRow[] {
  return fakeDb.tables.radarApifyRun.filter((r) => r.scanId === scanId);
}

// Completes and delivers every started run (twice-delivered webhooks are a
// separate test), until the scan has nothing left in flight.
export async function driveScan(
  scanId: string,
  world: ApifyWorld,
): Promise<void> {
  for (let round = 0; round < 12; round++) {
    apifySim.completeAll((run) => world.itemsFor(run));
    const live = runsOf(scanId).filter(
      (r) =>
        r.apifyRunId && (r.status === "running" || r.status === "starting"),
    );
    if (live.length === 0) return;
    for (const row of live) {
      const accepted = await handleApifyWebhook({
        radarRunId: str(row.id),
        apifyRunId: str(row.apifyRunId),
        status: "SUCCEEDED",
        datasetId: null,
        eventType: "ACTOR.RUN.SUCCEEDED",
      });
      expect(accepted.accepted).toBe(true);
      await processApifyRun(str(row.id), { source: "webhook", ...deadline() });
    }
  }
  throw new Error(`scan ${scanId} did not settle`);
}

export async function startScan(): Promise<string> {
  const started = await startActivityScan({
    trigger: "manual",
    requestedBy: "ops@example.com",
  });
  expect(started.status).toBe("started");
  if (started.status !== "started") throw new Error("scan did not start");
  await startPendingRuns(started.scanId, deadline());
  return started.scanId;
}

export async function runScan(world: ApifyWorld): Promise<string> {
  const scanId = await startScan();
  await driveScan(scanId, world);
  return scanId;
}

export function scanRow(id: string): FakeRow {
  const row = fakeDb.tables.radarScan.find((s) => s.id === id);
  if (!row) throw new Error("scan row missing");
  return row;
}

// The manual-scan guard refuses a scan within 30 min of the previous one.
export function ageScans(minutes: number): void {
  for (const s of fakeDb.tables.radarScan) {
    if (s.startedAt instanceof Date) {
      s.startedAt = new Date(s.startedAt.getTime() - minutes * 60_000);
    }
  }
}
