import { ptDateOf } from "../caps";
import {
  SDR_COMPETITOR_COMPANIES,
  SDR_DEFAULTS,
  SDR_LANE_CONFIG,
} from "../config";
import { RunReport, type LaneContext } from "../context";
import {
  DEFAULT_EMAIL_RAMP,
  resolveLaneSettings,
  type LaneLimits,
  type LaneSettingsRow,
} from "../lane-settings";
import { createLinearClient } from "../linear";
import { createMonacoClient } from "../monaco";
import { TokenBudget, type ReplyModel } from "../reply";
import type { SdrLaneId, SdrRunMode } from "../types";
import { FakeLinear } from "./fake-linear";
import { FakeMonaco } from "./fake-monaco";
import { MemoryStore } from "./memory-store";

// A lane context over the fakes, with the real clients and policies the
// runner would build for the lane.
export function laneHarness(
  lane: SdrLaneId,
  opts: {
    mode?: SdrRunMode;
    now?: Date;
    limitOverride?: number | null;
    model?: ReplyModel | null;
    tokenBudget?: number;
    monaco?: FakeMonaco;
    linear?: FakeLinear;
    store?: MemoryStore;
    allowed?: () => Promise<boolean>;
    // Per-lane settings as the command center would store them.
    laneRow?: Partial<LaneSettingsRow>;
    competitorCompanies?: string[];
  } = {},
) {
  const monaco = opts.monaco ?? new FakeMonaco();
  const linear = opts.linear ?? new FakeLinear();
  const store = opts.store ?? new MemoryStore();
  const cfg = SDR_LANE_CONFIG[lane];
  const now = opts.now ?? new Date("2026-11-04T14:10:00Z");
  const dryRun = opts.mode === "dry_run";
  monaco.campaignTemplates[SDR_DEFAULTS.emailCampaignId] =
    SDR_DEFAULTS.emailTemplateId;
  monaco.campaignTemplates[SDR_DEFAULTS.linkedinCampaignId] = null;
  const report = new RunReport();
  const limits: LaneLimits = resolveLaneSettings(lane, {
    cron: null,
    catchUpMinutes: null,
    perRun: null,
    perDay: null,
    cooldownDays: null,
    maxScreened: null,
    lookbackDays: null,
    autoPauseAfter: null,
    titlesPrimary: [],
    titlesSecondary: [],
    ...opts.laneRow,
  });
  const ctx: LaneContext = {
    lane,
    runId: "run_test_abcdef",
    mode: opts.mode ?? "live",
    now,
    ptDate: ptDateOf(now),
    settings: {
      operatorMonacoUserId: SDR_DEFAULTS.monacoUserId,
      emailCampaignId: SDR_DEFAULTS.emailCampaignId,
      emailTemplateId: SDR_DEFAULTS.emailTemplateId,
      linkedinCampaignId: SDR_DEFAULTS.linkedinCampaignId,
      linearProjectId: SDR_DEFAULTS.linearProjectId,
      linearAssigneeEmail: SDR_DEFAULTS.linearAssigneeEmail,
      reservedCompanies: ["Cursor", "OpenAI"],
      competitorCompanies: opts.competitorCompanies ?? [
        ...SDR_COMPETITOR_COMPANIES,
      ],
      emailRamp: DEFAULT_EMAIL_RAMP,
    },
    limits,
    monaco: createMonacoClient(monaco.caller, {
      lane,
      tools: cfg.monacoTools,
      campaignIds:
        lane === "email_outbound"
          ? [SDR_DEFAULTS.emailCampaignId]
          : lane === "linkedin_outbound"
            ? [SDR_DEFAULTS.linkedinCampaignId]
            : [],
      sequenceActions: cfg.sequenceActions,
      dryRun,
    }),
    linear: createLinearClient(linear.caller, {
      lane,
      ops: cfg.linearOps,
      projectId: SDR_DEFAULTS.linearProjectId,
      assigneeEmail: SDR_DEFAULTS.linearAssigneeEmail,
      dryRun,
    }),
    store,
    model: opts.model ?? null,
    budget: new TokenBudget(opts.tokenBudget ?? 1_200_000),
    report,
    limitOverride: opts.limitOverride ?? null,
    deadlineAt: Date.now() + 10 * 60_000,
    clock: () => Date.now(),
    sleep: async () => undefined,
    stillAllowed: opts.allowed ?? (async () => true),
  };
  return { ctx, monaco, linear, store, report };
}
