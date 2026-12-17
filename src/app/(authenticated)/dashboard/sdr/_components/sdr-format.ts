import dayjs from "~/lib/dayjs";
import type { SdrLaneId } from "~/server/sdr/types";

// Client-safe formatting for the SDR command center.

export const SDR_RUNS_INPUT = { limit: 30 } as const;
export const SDR_LEDGER_INPUT = { limit: 50 } as const;

// Lanes in the order the page shows them: by their SDR number.
export const LANE_ORDER: readonly SdrLaneId[] = [
  "email_outbound",
  "linkedin_outbound",
  "daily_report",
  "reply_watch",
];

export const LANE_SHORT: Record<SdrLaneId, string> = {
  email_outbound: "SDR 1 email",
  linkedin_outbound: "SDR 3 LinkedIn",
  daily_report: "SDR 4 report",
  reply_watch: "SDR 5 watch",
};

export function laneRank(lane: string): number {
  const i = (LANE_ORDER as readonly string[]).indexOf(lane);
  return i < 0 ? LANE_ORDER.length : i;
}

const BLOCKED_TEXT: Record<string, string> = {
  monaco_key_missing: "No Monaco key set",
  linear_key_missing: "No Linear key set",
  keys_unreadable: "Keys could not be decrypted (encryption key changed?)",
  monaco_unreachable: "Monaco did not answer",
  monaco_identity_mismatch:
    "The Monaco key acts as someone other than the configured user",
  linear_unreachable: "Linear did not answer",
  token_budget: "Token budget reached",
  paused_mid_run: "Paused while running",
};

export function blockedText(reason: string | null): string {
  if (!reason) return "Blocked";
  return BLOCKED_TEXT[reason] ?? reason.replace(/_/g, " ");
}

export function pausedText(
  reason: string | null,
  autoPauseAfter?: number,
): string {
  if (reason === "new") return "Not started yet";
  if (reason === "auto_failures") {
    return `Paused itself after ${autoPauseAfter ?? 3} failed runs in a row`;
  }
  return "Paused";
}

export function when(date: Date | string | null): string {
  if (!date) return "never";
  return dayjs(date).fromNow();
}

export function stamp(date: Date | string | null): string {
  if (!date) return "";
  return dayjs(date).format("MMM D, h:mm A");
}

export function tokens(n: number): string {
  if (n >= 1_000_000)
    return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

// 1200000 -> "1,200,000".
export function num(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function countLabel(key: string): string {
  return key.replace(/_/g, " ");
}

export function duration(
  start: Date | string,
  end: Date | string | null,
): string {
  if (!end) return "";
  const s = dayjs(end).diff(dayjs(start), "second");
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

// Newlines or commas to a clean list.
export function parseList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

export function shortId(id: string | null): string {
  return id ? `${id.slice(0, 8)}…` : "";
}
