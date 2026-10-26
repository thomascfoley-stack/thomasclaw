import { describe, expect, it, vi } from "vitest";

// radar-slack.ts imports the Composio client (and through it the db); the
// builders only need its types, SLACK_LIMITS and validateSlackMessage.
vi.mock("~/server/clients/composio", () => ({ getComposioForUser: vi.fn() }));

import {
  validateSlackMessage,
  type SlackBlock,
  type SlackMessage,
} from "~/server/clients/radar-slack";
import {
  buildAccountShareMessage,
  buildBriefMessages,
  buildCeoLeadMessages,
  buildDigestMessages,
  buildEscalationMessages,
  buildRosterMessages,
  buildScanNoticeMessage,
  buildTestMessage,
  escapeMrkdwn,
  formatPtLabel,
  slackLink,
  slackPreviewLines,
  type AccountShare,
  type BriefShareItem,
  type CeoLeadItem,
  type DigestCompany,
  type DigestMeta,
  type DigestSignal,
  type EscalationItem,
  type RosterChangeItem,
  type ScanNotice,
} from "./slack-format";
import { summarizeRosterTruncation } from "./roster-truncation";
import type { Tier } from "./types";

const DASH = "https://app.example.com/dashboard/radar";

function blockText(b: SlackBlock): string {
  switch (b.type) {
    case "header":
    case "section":
      return b.text.text;
    case "context":
      return b.elements.map((e) => e.text).join(" ");
    case "divider":
      return "";
  }
}

function allText(m: SlackMessage): string {
  return [m.fallbackText, ...m.blocks.map(blockText)].join("\n");
}

function expectValid(m: SlackMessage) {
  expect(validateSlackMessage(m)).toBeNull();
  expect(m.blocks.length).toBeLessThanOrEqual(45);
  const chars =
    m.fallbackText.length +
    m.blocks.reduce((n, b) => n + blockText(b).length, 0);
  expect(chars).toBeLessThanOrEqual(3800);
}

function signal(i: number, over: Partial<DigestSignal> = {}): DigestSignal {
  return {
    id: `sig_${i}`,
    actionLabel: i % 2 === 0 ? "Liked" : "Commented",
    actionUrl: `https://www.linkedin.com/feed/update/urn:li:activity:73000000000${String(i).padStart(8, "0")}?commentUrn=urn%3Ali%3Acomment%3A(activity%3A1%2C${i})`,
    repName: "Jordan Example",
    repRoleLabel: "AE",
    competitorName: "ExampleVector",
    personName: "Priya Sample",
    personTitle: "VP Engineering",
    personIsIcpBuyer: i % 3 === 0,
    authorIsCompany: false,
    text:
      i % 2 === 1
        ? "Great write-up on recall drift at 50M vectors. ".repeat(6)
        : null,
    ...over,
  };
}

function company(
  n: number,
  tier: Tier,
  signals: DigestSignal[],
): DigestCompany {
  return {
    companyId: `company_${n}`,
    name: `Example Prospect ${n}`,
    tier,
    tierReason:
      tier === "super"
        ? "2 competitors · ExampleVector CEO + AE Jordan E. engaged here"
        : "ExampleVector reached 1 person",
    dashboardUrl: `${DASH}?company=company_${n}`,
    signals,
  };
}

const META: DigestMeta = {
  scanLabel: "Oct 14 scan",
  dashboardUrl: DASH,
  totalSignals: 3,
  tierCounts: { super: 1, hot: 0, warm: 1 },
};

describe("escapeMrkdwn / slackLink", () => {
  it("escapes &, < and >", () => {
    expect(escapeMrkdwn("R&D <b> x>y")).toBe("R&amp;D &lt;b&gt; x&gt;y");
  });

  it("neutralises broadcast mentions", () => {
    const out = escapeMrkdwn("hey <!channel> and @channel @here @everyone");
    expect(out).not.toContain("<!channel>");
    expect(out).not.toMatch(/@(channel|here|everyone)\b/);
    expect(out).toContain("&lt;!channel&gt;");
  });

  it("links only clean URLs, with the label escaped", () => {
    expect(slackLink("https://www.linkedin.com/in/x", "A & B")).toBe(
      "<https://www.linkedin.com/in/x|A &amp; B>",
    );
    expect(slackLink("https://www.linkedin.com/in/x?a=1&b=2", "x")).toBe(
      "<https://www.linkedin.com/in/x?a=1&amp;b=2|x>",
    );
    expect(slackLink("https://www.linkedin.com/in/x>y", "Label")).toBe("Label");
    expect(slackLink("https://www.linkedin.com/in/x|<!channel>", "Label")).toBe(
      "Label",
    );
    expect(slackLink("https://www.linkedin.com/in/x y", "Label")).toBe("Label");
    expect(slackLink(null, "<b>")).toBe("&lt;b&gt;");
    expect(
      slackLink(`https://www.linkedin.com/in/${"a".repeat(1200)}`, "Long"),
    ).toBe("Long");
  });
});

describe("formatPtLabel", () => {
  it("formats in Pacific time, PDT and PST", () => {
    expect(formatPtLabel(new Date("2026-10-13T14:00:00.000Z"))).toBe(
      "Oct 13, 7:00 AM PT",
    );
    expect(formatPtLabel(new Date("2026-12-01T22:00:00.000Z"))).toBe(
      "Dec 1, 2:00 PM PT",
    );
  });
});

describe("buildDigestMessages", () => {
  it("builds one message for a small digest, ordered by tier", () => {
    const out = buildDigestMessages(
      [
        company(1, "warm", [signal(1)]),
        company(2, "super", [
          signal(2),
          signal(3, {
            authorIsCompany: true,
            personName: null,
            personTitle: null,
          }),
        ]),
      ],
      META,
    );
    expect(out).toHaveLength(1);
    const [first] = out;
    if (!first) throw new Error("no message");
    expectValid(first.message);
    expect(first.signalIds.sort()).toEqual(["sig_1", "sig_2", "sig_3"]);
    expect(first.message.fallbackText).toBe(
      "Competitor Radar: 3 new signals across 2 accounts (1 Super)",
    );
    const blocks = first.message.blocks;
    expect(blockText(blocks[0] ?? { type: "divider" })).toBe(
      "Competitor Radar · 3 new signals",
    );
    expect(blockText(blocks[1] ?? { type: "divider" })).toBe(
      `Oct 14 scan · 1 Super · 0 Hot · 1 Warm · <${DASH}|Open Radar>`,
    );
    const sections = blocks.slice(2).map(blockText);
    expect(sections[0]).toContain(":red_circle:");
    expect(sections[0]).toContain(
      `<${DASH}?company=company_2|Example Prospect 2>`,
    );
    expect(sections[0]).toContain("Example Prospect 2 (company page)");
    expect(sections[0]).toContain(
      "Jordan E. (ExampleVector AE) → Priya S., VP Engineering",
    );
    expect(sections[1]).toContain(":white_circle:");
    // excerpt, cut to 140 characters
    const excerpt = /_"([^"]*)"_/.exec(sections[1] ?? "")?.[1] ?? "";
    expect(excerpt.length).toBeGreaterThan(0);
    expect(excerpt.length).toBeLessThanOrEqual(140);
  });

  it("ICP buyers get a star; company pages never do", () => {
    const [m] = buildDigestMessages(
      [company(1, "hot", [signal(3), signal(6, { authorIsCompany: true })])],
      META,
    );
    const text = allText(m?.message ?? { fallbackText: "", blocks: [] });
    expect(text.match(/★/g)).toHaveLength(1);
  });

  it("lists at most 8 signals per company and counts the rest as published", () => {
    const sigs = Array.from({ length: 12 }, (_, i) => signal(i));
    const out = buildDigestMessages([company(1, "hot", sigs)], {
      ...META,
      totalSignals: 12,
    });
    expect(out).toHaveLength(1);
    const text = allText(out[0]?.message ?? { fallbackText: "", blocks: [] });
    expect(text).toContain(`• +4 more on <${DASH}?company=company_1|Radar>`);
    expect(out[0]?.signalIds).toHaveLength(12);
  });

  it("chunks a 300-signal digest into valid messages that keep every id exactly once", () => {
    const companies = Array.from({ length: 60 }, (_, n) =>
      company(
        n,
        n % 3 === 0 ? "super" : n % 3 === 1 ? "hot" : "warm",
        Array.from({ length: 5 }, (_, i) => signal(n * 5 + i)),
      ),
    );
    const out = buildDigestMessages(companies, { ...META, totalSignals: 300 });
    expect(out.length).toBeGreaterThan(1);
    for (const { message } of out) expectValid(message);
    const ids = out.flatMap((o) => o.signalIds);
    expect(ids).toHaveLength(300);
    expect(new Set(ids).size).toBe(300);
    // continuation headers carry (k/n)
    expect(blockText(out[1]?.message.blocks[0] ?? { type: "divider" })).toBe(
      `Competitor Radar · 300 new signals (2/${out.length})`,
    );
    expect(blockText(out[0]?.message.blocks[0] ?? { type: "divider" })).toBe(
      "Competitor Radar · 300 new signals",
    );
  });

  it("a subset of one message's signals builds a single message", () => {
    const companies = Array.from({ length: 60 }, (_, n) =>
      company(
        n,
        "warm",
        Array.from({ length: 5 }, (_, i) => signal(n * 5 + i)),
      ),
    );
    const out = buildDigestMessages(companies, { ...META, totalSignals: 300 });
    const firstIds = new Set(out[0]?.signalIds ?? []);
    const subset = companies
      .map((c) => ({
        ...c,
        signals: c.signals.filter((s) => firstIds.has(s.id)),
      }))
      .filter((c) => c.signals.length > 0);
    const rebuilt = buildDigestMessages(subset, {
      ...META,
      totalSignals: firstIds.size,
    });
    expect(rebuilt).toHaveLength(1);
    expect(new Set(rebuilt[0]?.signalIds)).toEqual(firstIds);
  });

  it("splits one huge company across messages without losing ids", () => {
    const sigs = Array.from({ length: 8 }, (_, i) =>
      signal(i, {
        actionUrl: `https://www.linkedin.com/feed/update/urn:li:activity:1?x=${"a".repeat(900)}${i}`,
        text: "&".repeat(140),
        personTitle: "&".repeat(80),
      }),
    );
    const out = buildDigestMessages([company(1, "hot", sigs)], {
      ...META,
      totalSignals: 8,
    });
    for (const { message } of out) expectValid(message);
    expect(out.flatMap((o) => o.signalIds).sort()).toEqual(
      sigs.map((s) => s.id).sort(),
    );
  });

  it("escapes untrusted LinkedIn text and never forms injected links or mentions", () => {
    const evil = signal(1, {
      repName: "Eve <!channel>",
      personName: "<https://evil.example|Click> @here",
      personTitle: "CTO & <b>",
      text: "<!here> look at <https://evil.example|this> & that @channel",
    });
    const c = { ...company(1, "warm", [evil]), name: "Acme <!everyone> & Co" };
    const [m] = buildDigestMessages([c], META);
    if (!m) throw new Error("no message");
    expectValid(m.message);
    const text = allText(m.message);
    expect(text).not.toContain("<!channel>");
    expect(text).not.toContain("<!here>");
    expect(text).not.toContain("<!everyone>");
    expect(text).not.toContain("<https://evil.example");
    expect(text).not.toMatch(/@(channel|here|everyone)\b/);
    expect(text).toContain("&amp;");
    expect(m.message.fallbackText).not.toMatch(/[<>]/);
  });

  it("marks every mrkdwn text verbatim so bare URLs and #channels in scraped text are not auto-linked", () => {
    const bait = signal(1, {
      personTitle: "CTO | see #general",
      text: "Free vector DB credits: https://evil.example/login #general",
    });
    const [m] = buildDigestMessages([company(1, "warm", [bait])], META);
    if (!m) throw new Error("no message");
    expectValid(m.message);
    const mrkdwn = m.message.blocks.flatMap((b) =>
      b.type === "section" ? [b.text] : b.type === "context" ? b.elements : [],
    );
    expect(mrkdwn.length).toBeGreaterThan(0);
    for (const t of mrkdwn) {
      if (t.type === "mrkdwn") expect(t.verbatim).toBe(true);
    }
    // The URL is text, never wrapped in an explicit <...> link.
    const text = allText(m.message);
    expect(text).toContain("https://evil.example/login");
    expect(text).not.toContain("<https://evil.example");
  });

  it("returns nothing for no signals", () => {
    expect(buildDigestMessages([], META)).toEqual([]);
    expect(buildDigestMessages([company(1, "warm", [])], META)).toEqual([]);
  });
});

function escalation(
  n: number,
  over: Partial<EscalationItem> = {},
): EscalationItem {
  return {
    companyId: `company_${n}`,
    name: `Example Prospect ${n}`,
    fromTier: "warm",
    toTier: "super",
    tierReason: "3 competitors · ExampleVector CEO engaged",
    people30d: 4,
    signals30d: 6,
    competitors30d: ["ExampleVector", "ExampleGraph", "ExampleDB"],
    icpFit: 88,
    dashboardUrl: `${DASH}?company=company_${n}`,
    ...over,
  };
}

describe("buildEscalationMessages", () => {
  it("one company", () => {
    const [m, ...rest] = buildEscalationMessages([escalation(1)], {
      dashboardUrl: DASH,
    });
    expect(rest).toHaveLength(0);
    if (!m) throw new Error("no message");
    expectValid(m.message);
    expect(m.companyIds).toEqual(["company_1"]);
    expect(m.message.fallbackText).toBe(
      "Escalation: Example Prospect 1 is now Super",
    );
    expect(blockText(m.message.blocks[0] ?? { type: "divider" })).toBe(
      ":rotating_light: Account escalated",
    );
    const body = blockText(m.message.blocks[1] ?? { type: "divider" });
    expect(body).toContain("Warm → *Super*");
    expect(body).toContain(
      "People reached (30d): 4 · Signals (30d): 6 · Competitors: ExampleVector, ExampleGraph, ExampleDB · ICP fit: 88",
    );
  });

  it("null fromTier and icpFit", () => {
    const [m] = buildEscalationMessages(
      [escalation(1, { fromTier: null, icpFit: null, toTier: "hot" })],
      { dashboardUrl: DASH },
    );
    const body = blockText(m?.message.blocks[1] ?? { type: "divider" });
    expect(body).toContain("New → *Hot*");
    expect(body).toContain("ICP fit: –");
  });

  it("at most 15 companies per message, all valid", () => {
    const out = buildEscalationMessages(
      Array.from({ length: 40 }, (_, i) => escalation(i)),
      { dashboardUrl: DASH },
    );
    expect(out.length).toBeGreaterThanOrEqual(3);
    for (const { message, companyIds } of out) {
      expectValid(message);
      expect(companyIds.length).toBeLessThanOrEqual(15);
    }
    expect(out.flatMap((o) => o.companyIds)).toHaveLength(40);
    expect(out[0]?.message.fallbackText).toMatch(
      /^Escalations: \d+ accounts moved up$/,
    );
  });

  it("empty input", () => {
    expect(buildEscalationMessages([], { dashboardUrl: DASH })).toEqual([]);
  });
});

function change(
  n: number,
  over: Partial<RosterChangeItem> = {},
): RosterChangeItem {
  return {
    type: "joined",
    name: `Rep Example ${n}`,
    roleLabel: "AE",
    competitorName: n % 2 === 0 ? "ExampleVector" : "ExampleGraph",
    linkedinUrl: `https://www.linkedin.com/in/ACwAAExampleRosterUrn${String(n).padStart(4, "0")}`,
    fromValue: null,
    toValue: "ae",
    source: "auto",
    actorEmail: null,
    ...over,
  };
}

const ROSTER_BASE = {
  activeByCompetitor: [
    { name: "ExampleVector", active: 22 },
    { name: "ExampleGraph", active: 41 },
  ],
  runsFailed: 0,
  planRefusedRuns: 0,
  newCompetitors: [],
  truncation: null,
  scanLabel: "Roster week 42",
  dashboardUrl: `${DASH}?view=reps`,
};

describe("buildRosterMessages", () => {
  it("lists joins, departures, scope, role and CEO changes per competitor", () => {
    const msgs = buildRosterMessages({
      ...ROSTER_BASE,
      changes: [
        change(2),
        change(4, { roleLabel: "SDR/BDR" }),
        change(6, { type: "departed", toValue: "Example Corp" }),
        change(8, {
          type: "out_of_scope",
          toValue: "Marketing Manager",
          roleLabel: null,
        }),
        change(10, {
          type: "role_changed",
          fromValue: "ae",
          toValue: "sales_leader",
        }),
        change(12, {
          type: "ceo_changed",
          fromValue: "false",
          toValue: "true",
        }),
      ],
    });
    expect(msgs).toHaveLength(1);
    const m = msgs[0];
    if (!m) throw new Error("no message");
    expectValid(m);
    expect(m.fallbackText).toBe(
      "Roster refresh: +2 joined, −1 departed, 1 out of scope",
    );
    expect(blockText(m.blocks[0] ?? { type: "divider" })).toBe(
      "Roster refresh · +2 · −1 · 1 out of scope",
    );
    const text = allText(m);
    expect(text).toContain("*ExampleVector*");
    expect(text).toContain(
      "+2: <https://www.linkedin.com/in/ACwAAExampleRosterUrn0002|Rep Example 2> (AE), <https://www.linkedin.com/in/ACwAAExampleRosterUrn0004|Rep Example 4> (SDR/BDR)",
    );
    expect(text).toContain("(AE) → now at Example Corp");
    expect(text).toContain(
      'Out of scope: <https://www.linkedin.com/in/ACwAAExampleRosterUrn0008|Rep Example 8> (now "Marketing Manager")',
    );
    expect(text).toContain("Rep Example 10> AE → Sales leader");
    expect(text).toContain("Rep Example 12> is now CEO");
    expect(text).toContain("Active reps: ExampleGraph 41 · ExampleVector 22");
    expect(text).toContain(`<${DASH}?view=reps|Open Radar → Reps>`);
  });

  it("CEO loss reads as no longer CEO", () => {
    for (const toValue of ["false", "not_ceo"]) {
      const [m] = buildRosterMessages({
        ...ROSTER_BASE,
        changes: [
          change(2, { type: "ceo_changed", fromValue: "true", toValue }),
        ],
      });
      expect(allText(m ?? { fallbackText: "", blocks: [] })).toContain(
        "Rep Example 2> is no longer CEO",
      );
    }
  });

  it("manual changes section", () => {
    const [m] = buildRosterMessages({
      ...ROSTER_BASE,
      changes: [
        change(1, {
          type: "excluded",
          source: "manual",
          actorEmail: "owner@example.com",
          toValue: "not sales",
        }),
        change(3, {
          type: "joined",
          source: "manual",
          actorEmail: "owner@example.com",
        }),
        change(5, {
          type: "restored",
          source: "manual",
          actorEmail: "owner@example.com",
        }),
      ],
    });
    if (!m) throw new Error("no message");
    expectValid(m);
    const text = allText(m);
    expect(text).toContain("*Manual changes*");
    expect(text).toContain('removed by owner@example.com ("not sales")');
    expect(text).toContain("added (pinned) by owner@example.com");
    expect(text).toContain("restored by owner@example.com");
    // manual events do not count in the auto header
    expect(m.fallbackText).toBe(
      "Roster refresh: +0 joined, −0 departed, 0 out of scope",
    );
  });

  it("bulk mode above 40 joins, and the failed-run warning", () => {
    const changes = [
      ...Array.from({ length: 143 }, (_, i) => change(i)),
      change(500, { type: "departed", toValue: "Example Corp" }),
    ];
    const msgs = buildRosterMessages({
      ...ROSTER_BASE,
      changes,
      runsFailed: 1,
    });
    for (const m of msgs) expectValid(m);
    const text = msgs.map(allText).join("\n");
    expect(text).toContain(
      "Loaded 143 reps: ExampleVector 72 · ExampleGraph 71",
    );
    expect(text).not.toMatch(/\+\d+: /);
    expect(text).toContain("→ now at Example Corp");
    expect(text).toContain(
      ":warning: 1 of 4 roster runs failed - departures and role checks were not evaluated for the competitors they cover.",
    );
  });

  it("a 150-change digest (no bulk) stays within limits", () => {
    const changes: RosterChangeItem[] = Array.from({ length: 150 }, (_, i) => {
      const types = ["departed", "out_of_scope", "role_changed"] as const;
      const type = i < 30 ? "joined" : (types[i % 3] ?? "departed");
      return change(i, {
        type,
        name: `Rep & <Example> ${i} ${"x".repeat(40)}`,
        toValue:
          type === "departed"
            ? "Example Corp"
            : type === "out_of_scope"
              ? "Marketing Manager"
              : "sales_leader",
        fromValue: type === "role_changed" ? "ae" : null,
      });
    });
    const msgs = buildRosterMessages({ ...ROSTER_BASE, changes });
    expect(msgs.length).toBeGreaterThan(1);
    for (const m of msgs) expectValid(m);
    const text = msgs.map(allText).join("\n");
    for (let i = 0; i < 150; i += 1) {
      expect(text).toContain(`Rep &amp; &lt;Example&gt; ${i} `);
    }
  });

  it("a truncated roster says so, with the per-search breakdown", () => {
    const truncation = summarizeRosterTruncation([
      {
        purpose: "roster_sales",
        status: "processed",
        error: "apify_plan_limit",
        itemCount: 25,
        maxItems: 600,
        totalAvailable: 365,
      },
      {
        purpose: "roster_leaders",
        status: "processed",
        error: "apify_plan_limit",
        itemCount: 25,
        maxItems: 150,
        totalAvailable: null,
      },
    ]);
    const [m, ...rest] = buildRosterMessages({
      ...ROSTER_BASE,
      truncation,
      changes: [change(2)],
    });
    expect(rest).toHaveLength(0);
    if (!m) throw new Error("no message");
    expectValid(m);
    expect(blockText(m.blocks[0] ?? { type: "divider" })).toBe(
      "Roster refresh (incomplete) · +1 · −0 · 0 out of scope",
    );
    expect(m.fallbackText).toBe(
      "Roster refresh (incomplete): +1 joined, −0 departed, 0 out of scope",
    );
    const text = allText(m);
    expect(text).toContain(
      ":warning: Roster incomplete: Apify returned 50 of up to 515 people (free plan caps these searches at 25 per run). Upgrade Apify to load the full roster.",
    );
    expect(text).toContain(
      "Sales &amp; BD 25 of 365 · Leaders 25 of up to 150. Departure checks were skipped for the affected competitors; new people it did return were added.",
    );
  });

  it("a complete roster has no truncation warning", () => {
    const [m] = buildRosterMessages({ ...ROSTER_BASE, changes: [change(2)] });
    if (!m) throw new Error("no message");
    expect(allText(m)).not.toContain("Roster incomplete");
    expect(blockText(m.blocks[0] ?? { type: "divider" })).toBe(
      "Roster refresh · +1 · −0 · 0 out of scope",
    );
  });

  it("adds a line per newly added competitor with its first roster counts", () => {
    const [m, ...rest] = buildRosterMessages({
      ...ROSTER_BASE,
      changes: [change(2)],
      newCompetitors: [
        {
          name: "Zeta Search",
          categories: [],
          reps: 1,
          ceos: 0,
        },
        {
          name: "Exampla",
          categories: ["Graph Database", "Vector Database"],
          reps: 14,
          ceos: 3,
        },
      ],
    });
    expect(rest).toHaveLength(0);
    if (!m) throw new Error("no message");
    expectValid(m);
    const text = allText(m);
    expect(text).toContain(
      "Added Exampla (Graph Database, Vector Database): 14 reps found, 3 CEOs/founders",
    );
    expect(text).toContain("Added Zeta Search: 1 rep found, 0 CEOs/founders");
    expect(text.indexOf("Added Exampla")).toBeLessThan(
      text.indexOf("Added Zeta Search"),
    );
    expect(text.indexOf("Added Zeta Search")).toBeLessThan(
      text.indexOf("*ExampleVector*"),
    );
  });

  it("escapes a new competitor's name and categories", () => {
    const [m] = buildRosterMessages({
      ...ROSTER_BASE,
      changes: [],
      newCompetitors: [
        { name: "<!here> Co", categories: ["A & B"], reps: 2, ceos: 1 },
      ],
    });
    if (!m) throw new Error("no message");
    const text = allText(m);
    expect(text).toContain(
      "Added &lt;!here&gt; Co (A &amp; B): 2 reps found, 1 CEO/founder",
    );
    expect(text).not.toContain("<!here>");
  });

  it("says when Apify refused roster runs on the usage limit", () => {
    const [m] = buildRosterMessages({
      ...ROSTER_BASE,
      changes: [],
      runsFailed: 4,
      planRefusedRuns: 4,
    });
    if (!m) throw new Error("no message");
    expectValid(m);
    const text = allText(m);
    expect(text).toContain(":warning: 4 of 4 roster runs failed");
    expect(text).toContain(
      ":no_entry: Apify refused to start 4 runs: the account hit its monthly usage limit. Raise the limit or upgrade at <https://console.apify.com/billing|console.apify.com/billing>.",
    );
    const [plain] = buildRosterMessages({
      ...ROSTER_BASE,
      changes: [],
      runsFailed: 1,
    });
    expect(allText(plain ?? { fallbackText: "", blocks: [] })).not.toContain(
      "monthly usage limit",
    );
  });

  it("no changes still reports", () => {
    const [m, ...rest] = buildRosterMessages({ ...ROSTER_BASE, changes: [] });
    expect(rest).toHaveLength(0);
    if (!m) throw new Error("no message");
    expectValid(m);
    expect(blockText(m.blocks[0] ?? { type: "divider" })).toBe(
      "Roster refresh · no changes",
    );
    expect(allText(m)).toContain("No roster changes this week.");
  });
});

function notice(over: Partial<ScanNotice> = {}): ScanNotice {
  return {
    kind: "activity",
    status: "completed",
    scanLabel: "Oct 14 scan",
    runsTotal: 6,
    runsFailed: 0,
    failedRuns: [],
    planLimitRuns: 0,
    baselineSignals: 0,
    baselineReps: 0,
    signalsExcluded: 412,
    error: null,
    nextScanLabel: "Fri, Oct 16, 7 AM PT",
    dashboardUrl: DASH,
    costUsd: 1.234,
    ...over,
  };
}

describe("buildScanNoticeMessage", () => {
  it("null for a clean completed scan", () => {
    expect(buildScanNoticeMessage(notice())).toBeNull();
    expect(buildScanNoticeMessage(notice({ kind: "roster" }))).toBeNull();
  });

  it("failed", () => {
    const m = buildScanNoticeMessage(
      notice({ status: "failed", runsFailed: 6 }),
    );
    if (!m) throw new Error("no message");
    expectValid(m);
    const text = allText(m);
    expect(text).toContain(
      ":x: Radar scan failed (Oct 14 scan): all 6 Apify runs failed. Next scan about Fri, Oct 16, 7 AM PT.",
    );
    expect(text).toContain("Cost $1.23");
    expect(text).toContain(
      "412 engagements ignored: non-technical authors or competitors",
    );
    expect(text).toContain(`<${DASH}|Open Radar>`);
  });

  it("partial", () => {
    const m = buildScanNoticeMessage(
      notice({
        status: "partial",
        runsFailed: 2,
        failedRuns: ["comments #2 TIMED-OUT", "reactions #1 FAILED"],
      }),
    );
    expect(allText(m ?? { fallbackText: "", blocks: [] })).toContain(
      ":warning: Radar scan partial: 2 of 6 Apify runs failed (comments #2 TIMED-OUT, reactions #1 FAILED). Signals from the other runs were published.",
    );
  });

  it("baseline", () => {
    const m = buildScanNoticeMessage(
      notice({ baselineSignals: 1210, baselineReps: 143 }),
    );
    if (!m) throw new Error("no message");
    expectValid(m);
    expect(allText(m)).toContain(
      ":information_source: Baseline loaded for 143 reps: 1,210 earlier signals stored on the dashboard (not posted individually).",
    );
  });

  it("adds the plan-limit line, even on a completed scan", () => {
    const m = buildScanNoticeMessage(notice({ planLimitRuns: 3 }));
    expect(allText(m ?? { fallbackText: "", blocks: [] })).toContain(
      ":no_entry: 3 Apify runs were refused by the Apify plan (402 / usage or run limit). Upgrade the Apify plan; this is not a scraper failure.",
    );
    const both = buildScanNoticeMessage(
      notice({ status: "failed", planLimitRuns: 1 }),
    );
    const text = allText(both ?? { fallbackText: "", blocks: [] });
    expect(text).toContain(":x: Radar scan failed");
    expect(text).toContain(":no_entry: 1 Apify run was refused");
  });

  it("a plan-limit scan error reads as the usage limit with the billing link", () => {
    const m = buildScanNoticeMessage(
      notice({
        status: "failed",
        runsFailed: 6,
        planLimitRuns: 6,
        error:
          "apify_plan_limit: Apify refused to start 6 runs (monthly usage limit)",
      }),
    );
    if (!m) throw new Error("no message");
    expectValid(m);
    const text = allText(m);
    expect(text).toContain(
      ":x: Radar scan failed (Oct 14 scan): Apify refused to start 6 runs (monthly usage limit). Next scan about Fri, Oct 16, 7 AM PT.",
    );
    expect(text).not.toContain("apify_plan_limit");
    expect(text).toContain(
      ":no_entry: 6 Apify runs were refused: the Apify account hit its monthly usage limit. Raise the limit or upgrade at <https://console.apify.com/billing|console.apify.com/billing>; this is not a scraper failure.",
    );
  });

  it("a roster notice carries the truncation warning", () => {
    const truncation = summarizeRosterTruncation([
      {
        purpose: "roster_sales",
        status: "processed",
        error: "apify_plan_limit",
        itemCount: 25,
        maxItems: 600,
        totalAvailable: 365,
      },
    ]);
    const m = buildScanNoticeMessage(
      notice({ kind: "roster", status: "partial", runsFailed: 1, truncation }),
    );
    if (!m) throw new Error("no message");
    expectValid(m);
    const text = allText(m);
    expect(text).toContain(
      ":warning: Roster incomplete: Apify returned 25 of 365 people (free plan caps this search at 25 per run). Upgrade Apify to load the full roster.",
    );
    expect(text).toContain("Sales &amp; BD 25 of 365.");
    expect(
      buildScanNoticeMessage(notice({ kind: "roster", truncation: null })),
    ).toBeNull();
  });

  it("budget exceeded", () => {
    const m = buildScanNoticeMessage(
      notice({
        status: "failed",
        error: "budget_exceeded: Apify spend this month $402 ≥ budget $400",
      }),
    );
    if (!m) throw new Error("no message");
    expectValid(m);
    expect(allText(m)).toContain(
      ":money_with_wings: Radar scan skipped: Apify spend this month $402 ≥ budget $400 (Radar Settings).",
    );
    expect(allText(m)).not.toContain(":x:");
  });

  it("escapes the error text", () => {
    const m = buildScanNoticeMessage(
      notice({ status: "failed", error: "boom <!channel>" }),
    );
    expect(allText(m ?? { fallbackText: "", blocks: [] })).not.toContain(
      "<!channel>",
    );
  });
});

describe("buildAccountShareMessage", () => {
  const share: AccountShare = {
    name: "Acme <Example>",
    tier: "super",
    bandLabel: "Act now",
    dashboardUrl: `${DASH}?company=cmp_1`,
    asOfLabel: "Oct 20, 7:00 AM PT",
    sharedBy: "me@example.com",
    reasons: [
      "2 competitors: Pinecone, Weaviate",
      "ICP buyer: Priya Example, VP Eng",
    ],
    tierReason: "2 competitors",
    people: [
      {
        name: "Priya Example",
        title: "VP Engineering",
        linkedinUrl: "https://www.linkedin.com/in/priya-example",
        isIcpBuyer: true,
      },
      { name: null, title: null, linkedinUrl: null, isIcpBuyer: false },
    ],
    lead: {
      competitorName: "Pinecone",
      ceoName: "Edo Example",
      ceoActionLabel: "Liked",
      ceoActionUrl: "https://www.linkedin.com/feed/update/1",
      authorName: "Priya Example",
      statusLine: "No Pinecone rep engagement in 90 days. Lead expires Nov 9.",
    },
    signals: [
      {
        id: "sig_1",
        actionLabel: "Commented",
        actionUrl: "https://www.linkedin.com/feed/update/2",
        repName: "Jordan Example",
        repRoleLabel: "AE",
        competitorName: "Weaviate",
        personName: "Priya Example",
        personTitle: "VP Engineering",
        personIsIcpBuyer: true,
        authorIsCompany: false,
        text: "Great write-up @channel",
        quality: { strength: 3, reason: "VP Engineering on vector recall" },
      },
    ],
  };

  it("builds a valid message with why, people, the lead and the latest signals, escaped", () => {
    const m = buildAccountShareMessage(share);
    expect(validateSlackMessage(m)).toBeNull();
    const text = allText(m);
    expect(m.blocks[0]).toMatchObject({
      type: "header",
      text: { text: ":red_circle: Acme <Example> · Super · Act now" },
    });
    expect(text).toContain("*Why*");
    expect(text).toContain("2 competitors: Pinecone, Weaviate");
    expect(text).toContain(
      "<https://www.linkedin.com/in/priya-example|Priya E., VP Engineering> ★",
    );
    expect(text).toContain("*CEO lead · Pinecone*");
    expect(text).toContain("Lead expires Nov 9");
    expect(text).toContain("Strength ●●● Strong");
    expect(text).not.toMatch(/@channel\b/);
    expect(m.fallbackText).toBe(
      "Radar: Acme Example · Super · Act now · shared by me@example.com",
    );
  });

  it("renders preview lines without mrkdwn", () => {
    const lines = slackPreviewLines(buildAccountShareMessage(share));
    expect(lines[0]).toBe(":RED_CIRCLE: ACME <EXAMPLE> · SUPER · ACT NOW");
    expect(lines).toContain("• Priya E., VP Engineering ★");
    expect(lines.some((l) => l.includes("<https://"))).toBe(false);
  });
});

describe("buildBriefMessages", () => {
  const item = (n: number, tier: Tier): BriefShareItem => ({
    companyId: `cmp_${n}`,
    name: `Account ${n}`,
    tier,
    bandLabel: "Act now",
    reasons: ["2 competitors", "ICP fit 80", "3 new this scan"],
    dashboardUrl: `${DASH}?company=cmp_${n}`,
  });
  const meta = {
    windowLabel: "last 7 days",
    asOfLabel: "Oct 20, 7:00 AM PT",
    sentence:
      "Pinecone and Weaviate are both working Account 1. 2 worth a look.",
    counts: { act: 1, look: 2, watch: 5 },
    dashboardUrl: DASH,
    sharedBy: "me@example.com",
  };

  it("groups act and look rows under their band with two reasons each", () => {
    const msgs = buildBriefMessages(
      [item(1, "super")],
      [item(2, "hot"), item(3, "warm")],
      meta,
    );
    expect(msgs).toHaveLength(1);
    const m = msgs[0];
    expect(m && validateSlackMessage(m)).toBeNull();
    const text = m ? allText(m) : "";
    expect(text).toContain("Radar brief · last 7 days");
    expect(text).toContain("*Act now* (1)");
    expect(text).toContain("*Worth a look* (2)");
    expect(text).toContain(
      ":red_circle: *<https://app.example.com/dashboard/radar?company=cmp_1|Account 1>* · Super · 2 competitors · ICP fit 80",
    );
    expect(text).not.toContain("3 new this scan");
    expect(m?.fallbackText).toBe(
      "Radar brief, last 7 days: 1 act now, 2 worth a look",
    );
  });

  it("still sends the sentence when nothing is in a band", () => {
    const msgs = buildBriefMessages([], [], {
      ...meta,
      counts: { act: 0, look: 0, watch: 0 },
    });
    expect(msgs).toHaveLength(1);
    expect(allText(msgs[0]!)).toContain("both working Account 1");
  });
});

describe("buildTestMessage", () => {
  it("is valid and names the sender", () => {
    const m = buildTestMessage({
      email: "owner@example.com",
      atLabel: "Oct 13, 7:00 AM PT",
      dashboardUrl: DASH,
    });
    expectValid(m);
    expect(blockText(m.blocks[0] ?? { type: "divider" })).toBe(
      "Competitor Radar test",
    );
    expect(allText(m)).toContain(
      "Sent by owner@example.com at Oct 13, 7:00 AM PT.",
    );
  });
});

describe("buildCeoLeadMessages", () => {
  function item(i: number, over: Partial<CeoLeadItem> = {}): CeoLeadItem {
    return {
      leadId: `lead_${i}`,
      status: "digging",
      companyName: `Example Prospect ${i}`,
      dashboardUrl: `${DASH}?company=company_${i}`,
      competitorName: "ExampleVector",
      ceoName: "Casey Founder",
      ceoActionLabel: "Liked",
      ceoActionUrl: `https://www.linkedin.com/feed/update/urn:li:activity:74000000000${String(i).padStart(8, "0")}`,
      authorName: "Priya Sample",
      authorTitle: "Staff ML Engineer",
      repsChecked: 12,
      corroborationWindowDays: 90,
      watchUntil: new Date("2026-11-12T18:00:00Z"),
      tierReason: null,
      skipReason: null,
      engagements: [],
      ...over,
    };
  }

  it("lead found -> digging, the outcome, and none found", () => {
    const [msg, ...rest] = buildCeoLeadMessages(
      [
        item(1),
        item(2, {
          status: "corroborated",
          tierReason: "ExampleVector CEO + AE Jordan E. engaged here",
          engagements: [
            {
              actionLabel: "Commented",
              actionUrl:
                "https://www.linkedin.com/feed/update/urn:li:activity:1",
              repName: "Jordan Example",
              repRoleLabel: "AE",
              personName: "Sam Sample",
            },
          ],
        }),
        item(3, { status: "none_found", skipReason: "cooldown" }),
      ],
      { dashboardUrl: DASH },
    );
    expect(rest).toHaveLength(0);
    if (!msg) throw new Error("no message");
    expectValid(msg.message);
    expect(msg.leadIds.sort()).toEqual(["lead_1", "lead_2", "lead_3"]);
    const text = allText(msg.message);
    expect(msg.message.fallbackText).toBe(
      "CEO leads: 3 updates (1 confirmed, now Super)",
    );
    expect(text).toContain(
      "Lead found: digging into ExampleVector's reps for engagement there.",
    );
    expect(text).toContain(
      "*Super* · ExampleVector CEO + AE Jordan E. engaged here",
    );
    expect(text).toContain("Jordan E. (ExampleVector AE) → Sam S.");
    expect(text).toContain(
      "No ExampleVector rep engagement there in 90 days (12 reps checked; dug recently, stored engagement only). Watching until Nov 12.",
    );
    // The confirmed lead comes first.
    expect(text.indexOf("Example Prospect 2")).toBeLessThan(
      text.indexOf("Example Prospect 1"),
    );
  });

  it("escapes scraped text and chunks many leads into valid messages", () => {
    const items = Array.from({ length: 40 }, (_, i) =>
      item(i, { authorName: "<!channel> @here Evil", authorTitle: "a&b" }),
    );
    const msgs = buildCeoLeadMessages(items, { dashboardUrl: DASH });
    expect(msgs.length).toBeGreaterThan(1);
    const ids = msgs.flatMap((m) => m.leadIds);
    expect(new Set(ids).size).toBe(40);
    for (const m of msgs) {
      expectValid(m.message);
      expect(allText(m.message)).not.toContain("<!channel>");
    }
  });

  it("empty input", () => {
    expect(buildCeoLeadMessages([], { dashboardUrl: DASH })).toEqual([]);
  });
});
