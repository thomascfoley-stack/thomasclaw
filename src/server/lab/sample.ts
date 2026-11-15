import "server-only";
import { db } from "~/server/clients/db";
import { isHydraConfigured, type HydraCorpus } from "~/server/clients/hydradb";
import { env } from "~/env";
import {
  labCollection,
  recordComparison,
  runComparison,
  type LabScope,
  type LabSurface,
} from "./run";

const DEFAULT_RATE = 0.1;
// However busy an account is, the Lab re-runs at most this many of its
// queries a day.
const DAILY_CAP = 40;
const MIN_QUERY_CHARS = 12;

export function labSampleRate(): number {
  return env.LAB_SAMPLE_RATE ?? DEFAULT_RATE;
}

export function shouldSample(rate: number, roll: number): boolean {
  return rate > 0 && roll < rate;
}

// A share of the live queries the app fires is run again, both ways, after
// the fact, and the numbers kept. Never awaited by the caller and never
// throws: a comparison that fails is simply not recorded. Callers skip
// incognito and memory-off requests before calling.
export function sampleLabComparison(params: {
  instanceId: string;
  userId: string;
  scope: LabScope;
  surface: LabSurface;
  corpus: HydraCorpus;
  query: string;
}): void {
  const query = params.query.trim();
  if (!isHydraConfigured() || query.length < MIN_QUERY_CHARS) return;
  if (!shouldSample(labSampleRate(), Math.random())) return;
  void (async () => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const today = await db.labComparison.count({
      where: {
        instanceId: params.instanceId,
        surface: { not: "manual" },
        createdAt: { gte: since },
      },
    });
    if (today >= DAILY_CAP) return;
    const collection = await labCollection(params);
    if (!collection) return;
    const run = await runComparison({
      collection,
      query,
      corpus: params.corpus,
    });
    await recordComparison({ ...params, query, metrics: run.metrics });
  })().catch((error: Error) => {
    console.error(`[lab] sample failed: ${error.message}`);
  });
}
