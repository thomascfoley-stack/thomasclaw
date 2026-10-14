// Shared mocks for the Radar orchestration tests. Test files wire them with
//   vi.mock("~/server/clients/db", async () => ({ db: (await import("./testing/fake-db")).fakeDb }));
//   vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
//   vi.mock("~/server/clients/apify", async (orig) => ({ ...(await orig()), ...(await import("./testing/harness")).apifyMock }));
//   vi.mock("~/server/clients/radar-slack", async (orig) => ({ ...(await orig()), ...(await import("./testing/harness")).slackMock }));
//   vi.mock("~/server/clients/qstash", async () => (await import("./testing/harness")).qstashMock);
// and drive a simulated Apify with `apifySim`.
import { vi } from "vitest";
import type {
  ApifyAdHocWebhook,
  ApifyRun,
  ApifyRunStatus,
} from "~/server/clients/apify";
import type {
  RadarSlackSender,
  SlackMessage,
} from "~/server/clients/radar-slack";
import type { RadarActorName } from "../config";
import type { JudgeModel } from "../quality-judge";
import type { JsonValue } from "../types";

type EnvShape = {
  NODE_ENV: "development" | "test" | "production";
  APIFY_TOKEN: string | undefined;
  RADAR_APIFY_WEBHOOK_SECRET: string | undefined;
  NEXT_PUBLIC_APP_URL: string | undefined;
  CRON_SECRET: string | undefined;
  QSTASH_TOKEN: string | undefined;
  QSTASH_CURRENT_SIGNING_KEY: string | undefined;
  QSTASH_NEXT_SIGNING_KEY: string | undefined;
};

export const ENV_DEFAULTS: EnvShape = {
  NODE_ENV: "test",
  APIFY_TOKEN: "apify_api_test_token",
  RADAR_APIFY_WEBHOOK_SECRET: undefined,
  NEXT_PUBLIC_APP_URL: undefined,
  CRON_SECRET: "cron_test_secret",
  QSTASH_TOKEN: undefined,
  QSTASH_CURRENT_SIGNING_KEY: undefined,
  QSTASH_NEXT_SIGNING_KEY: undefined,
};

export const envModule: { env: EnvShape } = { env: { ...ENV_DEFAULTS } };

export function resetEnv(overrides?: Partial<EnvShape>): void {
  Object.assign(envModule.env, ENV_DEFAULTS, overrides ?? {});
}

type StartArgs = {
  actorName: RadarActorName;
  input: Record<string, JsonValue>;
  webhooks: ApifyAdHocWebhook[];
  timeoutSecs: number;
  maxItems?: number;
  maxTotalChargeUsd?: number;
};

export const apifyMock = {
  startActorRun: vi.fn<(a: StartArgs) => Promise<ApifyRun>>(),
  getActorRun: vi.fn<(runId: string) => Promise<ApifyRun>>(),
  abortActorRun: vi.fn<(runId: string) => Promise<void>>(),
  listActorRuns: vi.fn<
    (
      actorName: RadarActorName,
      o: { limit: number },
    ) => Promise<
      Array<{
        id: string;
        actId: string;
        status: ApifyRunStatus;
        startedAt: string;
      }>
    >
  >(),
  getRunInput: vi.fn<(runId: string) => Promise<JsonValue | null>>(),
  getRunLog:
    vi.fn<(runId: string, o: { maxChars: number }) => Promise<string | null>>(),
  resolveActorId: vi.fn<(actorName: RadarActorName) => Promise<string>>(),
  getDatasetItems:
    vi.fn<
      (
        datasetId: string,
        o: { offset: number; limit: number },
      ) => Promise<{ items: JsonValue[]; total: number | null }>
    >(),
};

export const slackMock = {
  sendRadarSlackMessage:
    vi.fn<
      (
        sender: RadarSlackSender,
        m: SlackMessage,
        o?: { timeoutMs?: number },
      ) => Promise<{ ts: string | null }>
    >(),
};

export const qstashMock = {
  isQstashEnabled: vi.fn<() => boolean>(() => false),
  publishQstashMessage:
    vi.fn<
      (a: {
        destination: string;
        body: string;
        notBefore?: Date;
        deduplicationId?: string;
        retries?: number;
      }) => Promise<{ messageId: string } | null>
    >(),
  upsertQstashSchedule:
    vi.fn<
      (a: {
        scheduleId: string;
        destination: string;
        cron: string;
        body?: string;
        retries?: number;
      }) => Promise<{ scheduleId: string }>
    >(),
  getQstashSchedule: vi.fn<
    (scheduleId: string) => Promise<{
      scheduleId: string;
      destination: string;
      cron: string;
      isPaused: boolean;
    } | null>
  >(),
  verifyQstashSignature: vi.fn<() => Promise<boolean>>(),
  scheduleNextFire: vi.fn<() => Promise<void>>(),
  cancelScheduledFire: vi.fn<() => Promise<void>>(),
};

export function actIdOf(actorName: string): string {
  return `act${actorName.replace(/[^A-Za-z0-9]/g, "").slice(0, 20)}`;
}

// A tiny simulated Apify: runs start RUNNING; tests complete them with items.
type SimRun = ApifyRun & {
  actorName: RadarActorName;
  input: Record<string, JsonValue>;
  items: JsonValue[];
};

export const apifySim = {
  runs: new Map<string, SimRun>(),
  counter: 0,
  reset() {
    this.runs.clear();
    this.counter = 0;
  },
  // Installs default implementations on apifyMock (call after vi.resetAllMocks).
  install() {
    apifyMock.startActorRun.mockImplementation(async (a) => {
      this.counter += 1;
      const id = `apifyRun${String(this.counter).padStart(4, "0")}`;
      const run: SimRun = {
        id,
        actId: actIdOf(a.actorName),
        status: "RUNNING",
        defaultDatasetId: `dataset${String(this.counter).padStart(4, "0")}`,
        startedAt: new Date().toISOString(),
        finishedAt: null,
        statusMessage: null,
        usageTotalUsd: 0,
        actorName: a.actorName,
        input: a.input,
        items: [],
      };
      this.runs.set(id, run);
      return toRun(run);
    });
    apifyMock.getActorRun.mockImplementation(async (id) => {
      const run = this.runs.get(id);
      if (!run) throw new Error(`sim: unknown run ${id}`);
      return toRun(run);
    });
    apifyMock.getDatasetItems.mockImplementation(async (datasetId, o) => {
      const run = [...this.runs.values()].find(
        (r) => r.defaultDatasetId === datasetId,
      );
      const items = run?.items ?? [];
      return {
        items: items.slice(o.offset, o.offset + o.limit),
        total: items.length,
      };
    });
    apifyMock.resolveActorId.mockImplementation(async (name) => actIdOf(name));
    apifyMock.abortActorRun.mockResolvedValue(undefined);
    apifyMock.listActorRuns.mockResolvedValue([]);
    apifyMock.getRunInput.mockResolvedValue(null);
    apifyMock.getRunLog.mockResolvedValue(null);
  },
  complete(
    id: string,
    items: JsonValue[],
    status: ApifyRunStatus = "SUCCEEDED",
    usageTotalUsd = 0.01,
  ) {
    const run = this.runs.get(id);
    if (!run) throw new Error(`sim: unknown run ${id}`);
    run.items = items;
    run.status = status;
    run.finishedAt = new Date().toISOString();
    run.usageTotalUsd = usageTotalUsd;
  },
  // Completes every RUNNING run, computing its items from its input.
  completeAll(
    itemsFor: (run: {
      actorName: RadarActorName;
      input: Record<string, JsonValue>;
    }) => JsonValue[],
  ) {
    for (const run of this.runs.values()) {
      if (run.status === "RUNNING") this.complete(run.id, itemsFor(run));
    }
  },
};

function toRun(r: SimRun): ApifyRun {
  return {
    id: r.id,
    actId: r.actId,
    status: r.status,
    defaultDatasetId: r.defaultDatasetId,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    statusMessage: r.statusMessage,
    usageTotalUsd: r.usageTotalUsd,
  };
}

export function deadline(ms = 270_000): { deadlineAt: number } {
  return { deadlineAt: Date.now() + ms };
}

// ---- Signal-quality judge (quality-model.ts) ----
// Test files wire it with
//   vi.mock("./quality-model", async () => (await import("./testing/harness")).qualityModelMock);
// The default judge answers "signal" for everything the rules leave open,
// so pipeline tests keep publishing; set `judgeState.model` (or null for
// "no key configured") per test. Plain functions, not vi.fn: they survive
// vi.resetAllMocks().

export type FakeJudgeAnswer = {
  verdict: "signal" | "noise";
  reason: string;
  strength: 1 | 2 | 3;
};

export function fakeJudgeModel(
  answer: (prompt: string) => FakeJudgeAnswer | string | Error = () => ({
    verdict: "signal",
    reason: "Test judge: technical buyer on a work topic",
    strength: 2,
  }),
  o: { delayMs?: number } = {},
): JudgeModel & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    id: "test-judge",
    prompts,
    call: async ({ prompt }) => {
      prompts.push(prompt);
      if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
      const a = answer(prompt);
      if (a instanceof Error) throw a;
      return {
        text: typeof a === "string" ? a : JSON.stringify(a),
        inputTokens: 900,
        outputTokens: 40,
      };
    },
  };
}

export const judgeState: { model: JudgeModel | null } = {
  model: fakeJudgeModel(),
};

export function resetJudge(): void {
  judgeState.model = fakeJudgeModel();
}

export const qualityModelMock = {
  getQualityJudgeModel: (): JudgeModel | null => judgeState.model,
};
