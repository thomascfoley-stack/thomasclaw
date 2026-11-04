import { z } from "zod";
import {
  SDR_CAPS,
  SDR_EMAIL_TITLES_PRIMARY,
  SDR_EMAIL_TITLES_SECONDARY,
  SDR_LANE_CONFIG,
  SDR_LIMITS,
  SDR_LINKEDIN_TITLES_EQUIVALENT,
  SDR_LINKEDIN_TITLES_EXACT,
  SDR_SCREENING,
  SDR_TIMING,
} from "./config";
import { isValidCron } from "./cron-schedule";
import type { JsonValue, SdrLaneId } from "./types";

// Pure: what one lane runs with, from its row's settings over the code
// defaults. A null (or empty) column means the default; every number is
// clamped to SDR_LIMITS, so no setting can take a lane past the ceilings the
// code sets. The runner resolves this once per run and hands it to the lane
// as ctx.limits; nothing a run reads can change it.

export const emailRampSchema = z
  .array(
    z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      cap: z.number().int().min(0).max(SDR_LIMITS.perDayMax),
    }),
  )
  .min(1)
  .max(SDR_LIMITS.rampStepsMax);
export type EmailRamp = z.infer<typeof emailRampSchema>;

export const DEFAULT_EMAIL_RAMP: EmailRamp = [...SDR_CAPS.email.ramp];

export function resolveEmailRamp(
  value: JsonValue | null | undefined,
): EmailRamp {
  const parsed = emailRampSchema.safeParse(value);
  if (!parsed.success) return DEFAULT_EMAIL_RAMP;
  return [...parsed.data].sort((a, b) => a.from.localeCompare(b.from));
}

export type LaneSettingsRow = {
  cron: string | null;
  catchUpMinutes: number | null;
  perRun: number | null;
  perDay: number | null;
  cooldownDays: number | null;
  maxScreened: number | null;
  lookbackDays: number | null;
  autoPauseAfter: number | null;
  titlesPrimary: string[];
  titlesSecondary: string[];
};

export type LaneLimits = {
  cron: string;
  catchUpMinutes: number;
  // Enrolments a run may make (outbound lanes).
  perRun: number;
  // The flat daily cap; null for the email lane means "the ramp decides".
  perDay: number | null;
  cooldownDays: number;
  maxScreened: number;
  lookbackDays: number;
  autoPauseAfter: number;
  titlesPrimary: readonly string[];
  titlesSecondary: readonly string[];
};

export function laneDefaults(lane: SdrLaneId): LaneLimits {
  const cfg = SDR_LANE_CONFIG[lane];
  const base = {
    cron: cfg.cron,
    catchUpMinutes: cfg.catchUpMinutes,
    autoPauseAfter: SDR_TIMING.autoPauseAfterFailures,
    lookbackDays: SDR_SCREENING.watchLookbackDays,
    maxScreened: SDR_CAPS.linkedin.maxCardsScreened,
  };
  switch (lane) {
    case "email_outbound":
      return {
        ...base,
        perRun: SDR_CAPS.email.perRun,
        perDay: null,
        cooldownDays: SDR_SCREENING.emailAccountCooldownDays,
        titlesPrimary: SDR_EMAIL_TITLES_PRIMARY,
        titlesSecondary: SDR_EMAIL_TITLES_SECONDARY,
      };
    case "linkedin_outbound":
      return {
        ...base,
        perRun: SDR_CAPS.linkedin.perRun,
        perDay: SDR_CAPS.linkedin.perDay,
        cooldownDays: SDR_SCREENING.linkedinAccountCooldownDays,
        titlesPrimary: SDR_LINKEDIN_TITLES_EXACT,
        titlesSecondary: SDR_LINKEDIN_TITLES_EQUIVALENT,
      };
    default:
      return {
        ...base,
        perRun: 0,
        perDay: null,
        cooldownDays: 0,
        titlesPrimary: [],
        titlesSecondary: [],
      };
  }
}

function clamp(
  value: number | null,
  fallback: number,
  max: number,
  min = 0,
): number {
  if (value === null || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function titles(
  list: string[],
  fallback: readonly string[],
): readonly string[] {
  const cleaned = [...new Set(list.map((t) => t.trim()).filter(Boolean))].slice(
    0,
    SDR_LIMITS.titlesMax,
  );
  return cleaned.length > 0 ? cleaned : fallback;
}

export function resolveLaneSettings(
  lane: SdrLaneId,
  row: LaneSettingsRow | null | undefined,
): LaneLimits {
  const d = laneDefaults(lane);
  if (!row) return d;
  return {
    cron: row.cron && isValidCron(row.cron) ? row.cron.trim() : d.cron,
    catchUpMinutes: clamp(
      row.catchUpMinutes,
      d.catchUpMinutes,
      SDR_LIMITS.catchUpMinutesMax,
    ),
    perRun: clamp(row.perRun, d.perRun, SDR_LIMITS.perRunMax),
    perDay:
      row.perDay === null
        ? d.perDay
        : clamp(row.perDay, d.perDay ?? 0, SDR_LIMITS.perDayMax),
    cooldownDays: clamp(
      row.cooldownDays,
      d.cooldownDays,
      SDR_LIMITS.cooldownDaysMax,
    ),
    maxScreened: clamp(
      row.maxScreened,
      d.maxScreened,
      SDR_LIMITS.maxScreenedMax,
      1,
    ),
    lookbackDays: clamp(
      row.lookbackDays,
      d.lookbackDays,
      SDR_LIMITS.lookbackDaysMax,
      1,
    ),
    autoPauseAfter: clamp(
      row.autoPauseAfter,
      d.autoPauseAfter,
      SDR_LIMITS.autoPauseAfterMax,
      1,
    ),
    titlesPrimary: titles(row.titlesPrimary, d.titlesPrimary),
    titlesSecondary: titles(row.titlesSecondary, d.titlesSecondary),
  };
}

// The email ramp's cap on a PT date: the last step whose date is on or
// before it.
export function rampCap(ramp: EmailRamp, ptDate: string): number {
  let cap = ramp[0]?.cap ?? SDR_CAPS.email.ramp[0].cap;
  for (const step of ramp) if (step.from <= ptDate) cap = step.cap;
  return cap;
}

// Today's cap for a lane: the flat cap when set, else the email ramp, else
// nothing (the watch and the report enrol nobody).
export function dailyCapFor(
  lane: SdrLaneId,
  limits: Pick<LaneLimits, "perDay">,
  ramp: EmailRamp,
  ptDate: string,
): number | null {
  if (limits.perDay !== null) return limits.perDay;
  if (lane === "email_outbound") return rampCap(ramp, ptDate);
  return null;
}
