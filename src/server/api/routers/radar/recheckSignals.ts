import { after } from "next/server";
import { radarProcedure } from "~/server/api/trpc";
import { requestRadarTick } from "~/server/radar/dispatch";
import {
  requestQualityRecheck,
  runQualityMaintenance,
} from "~/server/radar/quality-maintenance";
import { recheckSignalsInput } from "./recheckSignals.schema";

// The tRPC route's maxDuration is 120 s; the inline fallback stops well
// before it and leaves the rest to the next tick.
const INLINE_BUDGET_MS = 90_000;

// "Re-check signals" (docs/competitor-radar.md 4.9): every stored ready or
// noise signal is judged again (rules re-run, LLM verdicts from the cache),
// then CEO leads and tiers are refreshed. The work runs in self-dispatched
// ticks (chunked, resumable, idempotent). Already-posted signals are never
// re-posted; never-posted rows that become signal go through the normal
// publisher, baseline rows stay held.
export const recheckSignals = radarProcedure
  .input(recheckSignalsInput)
  .mutation(async ({ ctx }) => {
    const now = new Date();
    const { alreadyActive } = await requestQualityRecheck({
      now,
      email: ctx.session.user.email,
    });
    // One is already running: its ticks carry on; nothing new to start.
    if (alreadyActive)
      return { requestedAt: null, dispatched: false, alreadyActive };
    const dispatched = await requestRadarTick({
      delaySec: 0,
      reason: "quality-recheck",
    });
    if (!dispatched) {
      // No reachable base URL (local dev): run it after the response.
      const deadlineAt = Date.now() + INLINE_BUDGET_MS;
      after(async () => {
        try {
          await runQualityMaintenance({
            now: new Date(),
            deadline: { deadlineAt },
          });
        } catch (error) {
          console.error(
            `[radar] inline signal re-check failed: ${error instanceof Error ? error.message : "non-Error thrown"}`,
          );
        }
      });
    }
    return { requestedAt: now, dispatched, alreadyActive };
  });
