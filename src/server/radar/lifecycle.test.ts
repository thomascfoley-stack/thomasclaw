import { describe, expect, it } from "vitest";

import {
  decideRecheckOutcome,
  decideRosterObservation,
  isRepMonitored,
  observeTitle,
  type RepSnapshot,
} from "./lifecycle";
import { TRACKED_ROLES } from "./types";

const NOW = new Date("2026-10-19T13:05:00.000Z");

function rep(over: Partial<RepSnapshot> = {}): RepSnapshot {
  return {
    id: "rep_example_1",
    competitorId: "cmp_alpha",
    status: "active",
    role: "ae",
    isCeo: false,
    pinned: false,
    title: "Account Executive",
    ...over,
  };
}

describe("observeTitle", () => {
  it("classifies role and CEO flag from the title", () => {
    expect(observeTitle("Strategic Account Executive")).toEqual({
      title: "Strategic Account Executive",
      role: "ae",
      isCeo: false,
    });
    expect(observeTitle("Founder & CEO")).toMatchObject({
      role: "ceo_founder",
      isCeo: true,
    });
    expect(observeTitle("Co-Founder")).toMatchObject({
      role: "ceo_founder",
      isCeo: false,
    });
    expect(observeTitle("Marketing Manager").role).toBeNull();
  });
});

describe("decideRosterObservation", () => {
  it("creates a new tracked person as active with a joined event", () => {
    const d = decideRosterObservation(null, {
      ...observeTitle("Founding BDR"),
      competitorId: "cmp_alpha",
    });
    expect(d).toEqual({
      update: {
        status: "active",
        role: "sdr_bdr",
        isCeo: false,
        title: "Founding BDR",
        competitorId: "cmp_alpha",
      },
      events: [{ type: "joined", fromValue: null, toValue: "sdr_bdr" }],
    });
  });

  it("skips a new person with an untracked title", () => {
    expect(decideRosterObservation(null, observeTitle("Recruiter"))).toBeNull();
  });

  it("refreshes an active rep without events when nothing material changed", () => {
    const d = decideRosterObservation(
      rep(),
      observeTitle("Senior Account Executive"),
    );
    expect(d?.update).toEqual({
      role: "ae",
      isCeo: false,
      title: "Senior Account Executive",
    });
    expect(d?.events).toEqual([]);
  });

  it("records role_changed when the role changes (promotion)", () => {
    const d = decideRosterObservation(rep(), observeTitle("VP of Sales"));
    expect(d?.update.role).toBe("sales_leader");
    expect(d?.events).toEqual([
      { type: "role_changed", fromValue: "ae", toValue: "sales_leader" },
    ]);
  });

  it("records ceo_changed when a founder becomes CEO", () => {
    const d = decideRosterObservation(
      rep({ role: "ceo_founder", title: "Co-Founder" }),
      observeTitle("Co-Founder & CEO"),
    );
    expect(d?.update).toMatchObject({ isCeo: true, role: "ceo_founder" });
    expect(d?.events).toEqual([
      { type: "ceo_changed", fromValue: "not_ceo", toValue: "ceo" },
    ]);
  });

  it("CEO steps down but stays a founder: stays active, ceo_changed only", () => {
    const d = decideRosterObservation(
      rep({ role: "ceo_founder", isCeo: true, title: "Co-Founder & CEO" }),
      observeTitle("Co-Founder & Chief Product Officer"),
    );
    expect(d?.update.status).toBeUndefined();
    expect(d?.update.isCeo).toBe(false);
    expect(d?.events).toEqual([
      { type: "ceo_changed", fromValue: "ceo", toValue: "not_ceo" },
    ]);
  });

  it("CEO steps down to an untracked title: out_of_scope plus ceo_changed", () => {
    const d = decideRosterObservation(
      rep({ role: "ceo_founder", isCeo: true, title: "CEO" }),
      observeTitle("Executive Chairman"),
    );
    expect(d?.update).toMatchObject({
      status: "out_of_scope",
      isCeo: false,
      title: "Executive Chairman",
    });
    expect(d?.events).toEqual([
      {
        type: "out_of_scope",
        fromValue: "ceo_founder",
        toValue: "Executive Chairman",
      },
      { type: "ceo_changed", fromValue: "ceo", toValue: "not_ceo" },
    ]);
  });

  it("moves an active unpinned rep with an untracked title out of scope", () => {
    const d = decideRosterObservation(rep(), observeTitle("Marketing Manager"));
    expect(d?.update.status).toBe("out_of_scope");
    expect(d?.events).toEqual([
      { type: "out_of_scope", fromValue: "ae", toValue: "Marketing Manager" },
    ]);
  });

  it("keeps a pinned rep active with an untracked title (role -> null)", () => {
    const d = decideRosterObservation(
      rep({ pinned: true }),
      observeTitle("Marketing Manager"),
    );
    expect(d?.update.status).toBeUndefined();
    expect(d?.update).toMatchObject({ role: null, title: "Marketing Manager" });
    expect(d?.events).toEqual([
      { type: "role_changed", fromValue: "ae", toValue: null },
    ]);
  });

  it.each(["departed", "out_of_scope"] as const)(
    "reactivates a %s rep seen again with a tracked title",
    (status) => {
      const d = decideRosterObservation(
        rep({ status }),
        observeTitle("Account Executive"),
      );
      expect(d?.update).toMatchObject({
        status: "active",
        role: "ae",
        departedAt: null,
        departedToCompany: null,
      });
      expect(d?.events).toEqual([
        { type: "joined", fromValue: status, toValue: "ae" },
      ]);
    },
  );

  it("a departed rep who reappears at ANOTHER competitor moves there", () => {
    const d = decideRosterObservation(rep({ status: "departed" }), {
      ...observeTitle("Enterprise Account Executive"),
      competitorId: "cmp_beta",
      companyName: "Beta Vector",
    });
    expect(d?.update).toMatchObject({
      status: "active",
      competitorId: "cmp_beta",
    });
    expect(d?.events).toEqual([
      {
        type: "joined",
        fromValue: "departed",
        toValue: "ae",
        competitorId: "cmp_beta",
      },
    ]);
  });

  it("an active rep seen at another competitor records departed + joined", () => {
    const d = decideRosterObservation(rep(), {
      ...observeTitle("Account Executive"),
      competitorId: "cmp_beta",
      companyName: "Beta Vector",
    });
    expect(d?.update).toMatchObject({ competitorId: "cmp_beta", role: "ae" });
    expect(d?.update.status).toBeUndefined();
    expect(d?.events.map((e) => e.type)).toEqual(["departed", "joined"]);
    expect(d?.events[0]?.toValue).toBe("Beta Vector");
    // Each event names the competitor it is about (digest grouping).
    expect(d?.events.map((e) => e.competitorId)).toEqual([
      rep().competitorId,
      "cmp_beta",
    ]);
  });

  it("departed or out_of_scope with an untracked title: title refresh only", () => {
    const d = decideRosterObservation(
      rep({ status: "departed" }),
      observeTitle("Sales Operations Manager"),
    );
    expect(d).toEqual({
      update: { title: "Sales Operations Manager" },
      events: [],
    });
  });

  it("never reactivates an excluded rep", () => {
    for (const title of ["Account Executive", "CEO", "Marketing Manager"]) {
      const d = decideRosterObservation(rep({ status: "excluded" }), {
        ...observeTitle(title),
        competitorId: "cmp_beta",
      });
      expect(d).toEqual({ update: { title }, events: [] });
    }
  });
});

describe("decideRecheckOutcome", () => {
  it("departs a rep whose current company is no longer the competitor", () => {
    const d = decideRecheckOutcome(
      rep(),
      {
        atCompetitor: false,
        title: "Account Executive",
        currentCompanyName: "Example Corp",
      },
      NOW,
    );
    expect(d.missed).toBe(false);
    expect(d.update).toEqual({
      status: "departed",
      departedAt: NOW,
      departedToCompany: "Example Corp",
    });
    expect(d.events).toEqual([
      { type: "departed", fromValue: "active", toValue: "Example Corp" },
    ]);
  });

  it("departs pinned reps too (the only automatic removal for pinned reps)", () => {
    const d = decideRecheckOutcome(
      rep({ pinned: true }),
      { atCompetitor: false, title: null, currentCompanyName: null },
      NOW,
    );
    expect(d.update.status).toBe("departed");
    expect(d.update.departedToCompany).toBeNull();
  });

  it("keeps a rep still at the competitor with a tracked title (search miss)", () => {
    const d = decideRecheckOutcome(
      rep(),
      {
        atCompetitor: true,
        title: "Senior Account Executive",
        currentCompanyName: "Alpha",
      },
      NOW,
    );
    expect(d.update.status).toBeUndefined();
    expect(d.update.title).toBe("Senior Account Executive");
    expect(d.events).toEqual([]);
  });

  it("same company with an untracked title: out_of_scope unless pinned", () => {
    const profile = {
      atCompetitor: true,
      title: "Product Marketing Manager",
      currentCompanyName: "Alpha",
    };
    const d = decideRecheckOutcome(rep(), profile, NOW);
    expect(d.update.status).toBe("out_of_scope");
    expect(d.events[0]).toEqual({
      type: "out_of_scope",
      fromValue: "ae",
      toValue: "Product Marketing Manager",
    });

    const pinned = decideRecheckOutcome(rep({ pinned: true }), profile, NOW);
    expect(pinned.update.status).toBeUndefined();
    expect(pinned.update.role).toBeNull();
  });

  it("CEO title change on re-check emits ceo_changed", () => {
    const d = decideRecheckOutcome(
      rep({ role: "ceo_founder", isCeo: true, title: "Founder & CEO" }),
      { atCompetitor: true, title: "Founder", currentCompanyName: "Alpha" },
      NOW,
    );
    expect(d.update).toMatchObject({ isCeo: false, role: "ceo_founder" });
    expect(d.events).toEqual([
      { type: "ceo_changed", fromValue: "ceo", toValue: "not_ceo" },
    ]);
  });

  it("not returned by the scraper: missed, nothing changes", () => {
    expect(decideRecheckOutcome(rep(), null, NOW)).toEqual({
      update: {},
      events: [],
      missed: true,
    });
  });

  it("ignores reps that are no longer active (e.g. removed meanwhile)", () => {
    const d = decideRecheckOutcome(
      rep({ status: "excluded" }),
      { atCompetitor: false, title: null, currentCompanyName: "Example Corp" },
      NOW,
    );
    expect(d).toEqual({ update: {}, events: [], missed: false });
  });
});

describe("isRepMonitored", () => {
  const all = [...TRACKED_ROLES];
  const noSdr = all.filter((r) => r !== "sdr_bdr");

  it("monitors only active reps", () => {
    expect(
      isRepMonitored({ status: "active", pinned: false, role: "ae" }, all),
    ).toBe(true);
    for (const status of ["departed", "out_of_scope", "excluded"]) {
      expect(isRepMonitored({ status, pinned: true, role: "ae" }, all)).toBe(
        false,
      );
    }
  });

  it("switching SDRs off stops monitoring them without changing their status", () => {
    const sdr = rep({ role: "sdr_bdr", title: "Founding BDR" });
    expect(isRepMonitored(sdr, all)).toBe(true);
    expect(isRepMonitored(sdr, noSdr)).toBe(false);
    // The roster refresh still treats the SDR as an active, tracked rep.
    const d = decideRosterObservation(sdr, observeTitle("Founding BDR"));
    expect(d?.update.status).toBeUndefined();
    expect(d?.events).toEqual([]);
  });

  it("pinned reps are monitored whatever their role", () => {
    expect(
      isRepMonitored({ status: "active", pinned: true, role: null }, noSdr),
    ).toBe(true);
    expect(
      isRepMonitored(
        { status: "active", pinned: true, role: "sdr_bdr" },
        noSdr,
      ),
    ).toBe(true);
  });
});
