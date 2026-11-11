import { describe, expect, it } from "vitest";
import { FakeLinear } from "../testing/fake-linear";
import { FakeMonaco } from "../testing/fake-monaco";
import { laneHarness } from "../testing/lane-context";
import { laneHealthLine, reportHealth, runDailyReport } from "./daily-report";

const NOW = new Date("2026-11-04T17:45:00Z");

describe("daily report lane", () => {
  it("posts one SDR daily update a day with Monaco's counts and the lanes' health", async () => {
    const fake = new FakeMonaco();
    const linear = new FakeLinear();
    linear.card({ title: "Mutiny" });
    const first = laneHarness("daily_report", { monaco: fake, linear, now: NOW });
    first.store.laneDays = first.store.laneDays.map((d) => ({ ...d, succeeded: 2 }));
    await runDailyReport(first.ctx);
    expect(linear.updates).toHaveLength(1);
    expect(linear.updates[0]?.health).toBe("onTrack");
    expect(linear.updates[0]?.body).toMatch(/^# SDR daily 2026-11-04/);
    expect(linear.updates[0]?.body).toMatch(/To contact cards assigned: 1/);
    expect(linear.updates[0]?.body).not.toMatch(/[–—]/);

    const again = laneHarness("daily_report", { monaco: fake, linear, now: NOW, store: first.store });
    await runDailyReport(again.ctx);
    expect(linear.updates).toHaveLength(1);
    expect(again.report.lines).toContain('"SDR daily 2026-11-04" was already posted.');
  });

  it("is at risk when a lane missed, failed or was blocked; paused lanes say so", () => {
    const ok = { lane: "email_outbound" as const, paused: false, succeeded: 1, failed: 0, blocked: 0 };
    expect(reportHealth([ok])).toBe("onTrack");
    expect(reportHealth([{ ...ok, succeeded: 0 }])).toBe("atRisk");
    expect(reportHealth([{ ...ok, blocked: 1 }])).toBe("atRisk");
    expect(reportHealth([{ ...ok, succeeded: 0, paused: true }])).toBe("onTrack");
    expect(laneHealthLine({ ...ok, succeeded: 0 })).toBe("SDR 1 Daily email outbound: MISSED");
    expect(laneHealthLine({ ...ok, paused: true })).toBe("SDR 1 Daily email outbound: PAUSED");
  });

  it("posts nothing in a dry run", async () => {
    const fake = new FakeMonaco();
    const linear = new FakeLinear();
    const { ctx, report } = laneHarness("daily_report", { monaco: fake, linear, now: NOW, mode: "dry_run" });
    await runDailyReport(ctx);
    expect(linear.updates).toHaveLength(0);
    expect(report.lines).toContain('Would post "SDR daily 2026-11-04".');
  });
});
