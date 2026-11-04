import { describe, expect, it } from "vitest";
import { SDR_CAPS, SDR_LIMITS } from "./config";
import {
  dailyCapFor,
  laneDefaults,
  resolveEmailRamp,
  resolveLaneSettings,
} from "./lane-settings";
import { laneHarness } from "./testing/lane-context";
import { FakeMonaco } from "./testing/fake-monaco";
import { runEmailOutbound } from "./lanes/email-outbound";

const empty = {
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
};

describe("lane settings", () => {
  it("falls back to the code defaults for an empty row", () => {
    expect(resolveLaneSettings("email_outbound", null)).toEqual(
      laneDefaults("email_outbound"),
    );
    expect(resolveLaneSettings("linkedin_outbound", empty)).toEqual(
      laneDefaults("linkedin_outbound"),
    );
    expect(laneDefaults("email_outbound").perRun).toBe(SDR_CAPS.email.perRun);
    expect(laneDefaults("linkedin_outbound").perDay).toBe(
      SDR_CAPS.linkedin.perDay,
    );
  });

  it("clamps every number to the code's ceilings, so no setting can exceed them", () => {
    const r = resolveLaneSettings("email_outbound", {
      ...empty,
      perRun: 999,
      perDay: 10_000,
      cooldownDays: -5,
      autoPauseAfter: 0,
      maxScreened: 0,
    });
    expect(r.perRun).toBe(SDR_LIMITS.perRunMax);
    expect(r.perDay).toBe(SDR_LIMITS.perDayMax);
    expect(r.cooldownDays).toBe(0);
    expect(r.autoPauseAfter).toBe(1);
    expect(r.maxScreened).toBe(1);
  });

  it("drops an invalid cron and empty titles back to the defaults", () => {
    const r = resolveLaneSettings("linkedin_outbound", {
      ...empty,
      cron: "not a cron",
      titlesPrimary: ["  ", ""],
      titlesSecondary: ["Head of AI", "Head of AI"],
    });
    expect(r.cron).toBe(laneDefaults("linkedin_outbound").cron);
    expect(r.titlesPrimary).toEqual(
      laneDefaults("linkedin_outbound").titlesPrimary,
    );
    expect(r.titlesSecondary).toEqual(["Head of AI"]);
  });

  it("takes the email cap from the ramp unless a flat cap is set", () => {
    const ramp = resolveEmailRamp([
      { from: "2026-11-01", cap: 5 },
      { from: "2026-11-10", cap: 50 },
    ]);
    expect(
      dailyCapFor("email_outbound", { perDay: null }, ramp, "2026-11-04"),
    ).toBe(5);
    expect(
      dailyCapFor("email_outbound", { perDay: null }, ramp, "2026-11-10"),
    ).toBe(50);
    expect(
      dailyCapFor("email_outbound", { perDay: 7 }, ramp, "2026-11-10"),
    ).toBe(7);
    expect(
      dailyCapFor("reply_watch", { perDay: null }, ramp, "2026-11-10"),
    ).toBeNull();
    expect(resolveEmailRamp({ bad: true })).toEqual(SDR_CAPS.email.ramp);
  });

  it("drives the email lane: a smaller per-run cap and the lane's own titles", async () => {
    const fake = new FakeMonaco();
    for (let i = 1; i <= 6; i += 1) {
      fake.account({ id: `a${i}`, name: `Company ${i}` });
      fake.contact({
        id: `c${i}`,
        account_id: `a${i}`,
        account_name: `Company ${i}`,
        email: `x${i}@company${i}.io`,
        title: i <= 3 ? "Head of Research" : "CTO",
      });
    }
    const { ctx, store } = laneHarness("email_outbound", {
      monaco: fake,
      laneRow: {
        perRun: 2,
        titlesPrimary: ["Head of Research"],
        titlesSecondary: ["nobody"],
      },
    });
    await runEmailOutbound(ctx);
    const enrolled = store
      .byKind("enrol")
      .map((r) => r.contactId)
      .sort();
    expect(enrolled).toEqual(["c1", "c2"]);
  });
});
