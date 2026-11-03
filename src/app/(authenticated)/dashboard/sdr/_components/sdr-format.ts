import dayjs from "~/lib/dayjs";

// Client-safe formatting for the SDR command center.

export const SDR_RUNS_INPUT = { limit: 30 } as const;
export const SDR_LEDGER_INPUT = { limit: 50 } as const;

const BLOCKED_TEXT: Record<string, string> = {
  monaco_key_missing: "No Monaco key set",
  linear_key_missing: "No Linear key set",
  keys_unreadable: "Keys could not be decrypted (ENCRYPTION_KEY changed?)",
  monaco_unreachable: "Monaco did not answer",
  monaco_identity_mismatch: "The Monaco key acts as someone other than the configured user",
  linear_unreachable: "Linear did not answer",
  token_budget: "Token budget reached",
  paused_mid_run: "Paused while running",
};

export function blockedText(reason: string | null): string {
  if (!reason) return "Blocked";
  return BLOCKED_TEXT[reason] ?? reason.replace(/_/g, " ");
}

const PAUSED_TEXT: Record<string, string> = {
  new: "Paused until its canary passes",
  operator: "Paused",
  auto_failures: "Paused after 3 failed runs in a row",
};

export function pausedText(reason: string | null): string {
  return (reason && PAUSED_TEXT[reason]) ?? "Paused";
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
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

export function countLabel(key: string): string {
  return key.replace(/_/g, " ");
}

export function duration(start: Date | string, end: Date | string | null): string {
  if (!end) return "";
  const s = dayjs(end).diff(dayjs(start), "second");
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}
