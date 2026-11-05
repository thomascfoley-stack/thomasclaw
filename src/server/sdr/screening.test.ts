import { describe, expect, it } from "vitest";
import { SDR_LINEAR_LABELS } from "./config";
import type { LinearCard } from "./linear";
import type { MonacoAccount, MonacoContact } from "./monaco";
import {
  accountBlockReason,
  cardPassOver,
  companyMatches,
  emailScreen,
  exclusionCode,
  hasOpenOpportunity,
  pickLinkedinContact,
  sdrText,
} from "./screening";

const none = new Set<string>();
const ctx = { pickedAccounts: none, optedOut: none, enrolled: none };
function contact(p: Partial<MonacoContact>): MonacoContact {
  return { id: "c1", account_id: "a1", account_name: "Acme", email: "jo@acme.io", ...p };
}

describe("emailScreen", () => {
  it("passes a work email at an ordinary company", () => {
    expect(emailScreen(contact({}), ctx)).toBeNull();
  });

  it("passes over personal, university and HydraDB addresses", () => {
    expect(emailScreen(contact({ email: "jo@gmail.com" }), ctx)).toBe("personal_domain");
    expect(emailScreen(contact({ email: "jo@proton.me" }), ctx)).toBe("personal_domain");
    expect(emailScreen(contact({ email: "jo@cs.stanford.edu" }), ctx)).toBe("university");
    expect(emailScreen(contact({ email: "jo@ox.ac.uk" }), ctx)).toBe("university");
    expect(emailScreen(contact({ email: "jo@hydradb.app" }), ctx)).toBe("own_domain");
    expect(emailScreen(contact({ email: null }), ctx)).toBe("no_email");
  });

  it("honours notes that rule out email", () => {
    for (const notes of [
      "LinkedIn only",
      "linkedin-only per Jitesh",
      "Do not email",
      "don't email him",
      "Get a work email first",
      "needs work email",
    ]) {
      expect(emailScreen(contact({ notes }), ctx)).toBe("notes_no_email");
    }
    expect(emailScreen(contact({ notes: "Met at a meetup, interested in graphs" }), ctx)).toBeNull();
  });

  it("skips competitors, do-not-contact, opted out, already enrolled and a second person at a picked account", () => {
    expect(emailScreen(contact({ account_name: "Neo4j, Inc." }), ctx)).toBe("competitor");
    expect(emailScreen(contact({ account_name: "mem0" }), ctx)).toBe("competitor");
    expect(emailScreen(contact({ do_not_contact: true }), ctx)).toBe("do_not_contact");
    expect(emailScreen(contact({}), { ...ctx, optedOut: new Set(["c1"]) })).toBe("opted_out");
    expect(emailScreen(contact({}), { ...ctx, enrolled: new Set(["c1"]) })).toBe("already_enrolled");
    expect(emailScreen(contact({}), { ...ctx, pickedAccounts: new Set(["a1"]) })).toBe(
      "same_account_in_run",
    );
  });
});

function card(p: Partial<LinearCard>): LinearCard {
  return {
    id: "i1",
    identifier: "GOT-1",
    title: "Mutiny",
    description: "**Tier:** Tier 2",
    createdAt: "2026-10-01T00:00:00Z",
    labelIds: [SDR_LINEAR_LABELS.direct, SDR_LINEAR_LABELS.toContact],
    notes: [],
    ...p,
  };
}
const cardCtx = {
  now: new Date("2026-11-04T14:00:00Z"),
  reservedCompanies: ["Cursor", "N8N"],
  enrolledIssueIds: new Set<string>(),
  skipCooldownDays: 30,
};

describe("cardPassOver", () => {
  it("screens an ordinary Tier 2 card", () => {
    expect(cardPassOver(card({}), cardCtx)).toBeNull();
  });

  it("passes over warm intros, Tier 1, reserved companies and enrolled cards", () => {
    expect(
      cardPassOver(card({ labelIds: [SDR_LINEAR_LABELS.warmIntros] }), cardCtx),
    ).toBe("warm_intro");
    expect(cardPassOver(card({ description: "**Tier:** Tier 1" }), cardCtx)).toBe("tier_1");
    expect(cardPassOver(card({ description: "Tier 12 list" }), cardCtx)).toBeNull();
    expect(cardPassOver(card({ title: "cursor" }), cardCtx)).toBe("reserved_company");
    expect(cardPassOver(card({ title: "n8n" }), cardCtx)).toBe("reserved_company");
    expect(
      cardPassOver(card({}), { ...cardCtx, enrolledIssueIds: new Set(["i1"]) }),
    ).toBe("already_enrolled");
    expect(
      cardPassOver(
        card({ notes: [{ body: "SDR enrolled 2026-10-30: Nikhil, CTO", createdAt: "" }] }),
        cardCtx,
      ),
    ).toBe("already_enrolled");
  });

  it("passes over a card skipped in the last 30 days, not an older skip", () => {
    const recent = card({ notes: [{ body: "SDR skipped 2026-10-20: open opportunity", createdAt: "" }] });
    const old = card({ notes: [{ body: "SDR skipped 2026-09-20: open opportunity", createdAt: "" }] });
    expect(cardPassOver(recent, cardCtx)).toBe("recently_skipped");
    expect(cardPassOver(old, cardCtx)).toBeNull();
  });
});

describe("account screening", () => {
  const acct = (p: Partial<MonacoAccount>): MonacoAccount => ({ id: "a1", name: "Mutiny", status: "Prospecting", ...p });
  const rule = { operatorUserId: "me", now: new Date("2026-11-04T00:00:00Z"), cooldownDays: 90 };

  it("allows an unowned or operator-owned prospecting account", () => {
    expect(accountBlockReason(acct({ owner: null }), rule)).toBeNull();
    expect(accountBlockReason(acct({ owner: { id: "me" } }), rule)).toBeNull();
  });

  it("blocks other owners, customer-like statuses and recent contact", () => {
    expect(accountBlockReason(acct({ owner: { id: "nishkarsh" } }), rule)).toBe("owned_by_other");
    for (const status of ["Customer", "OPPORTUNITY", "Disqualified", "Churned", "Inbound", "Nurture"]) {
      expect(accountBlockReason(acct({ status }), rule)).toBe("account_status");
    }
    expect(accountBlockReason(acct({ last_contacted_at: "2026-10-01T00:00:00Z" }), rule)).toBe(
      "contacted_recently",
    );
    expect(accountBlockReason(acct({ last_contacted_at: "2026-06-01T00:00:00Z" }), rule)).toBeNull();
  });

  it("treats every opportunity but lost or disqualified as open", () => {
    expect(hasOpenOpportunity([])).toBe(false);
    expect(hasOpenOpportunity([{ id: "o", stage: "closed-lost" }])).toBe(false);
    expect(hasOpenOpportunity([{ id: "o", stage: "Disqualified" }])).toBe(false);
    expect(hasOpenOpportunity([{ id: "o", stage: "Prospecting" }])).toBe(true);
    expect(hasOpenOpportunity([{ id: "o", stage: "closed-won" }])).toBe(true);
    expect(hasOpenOpportunity([{ id: "o", stage: "plg_customer" }])).toBe(true);
  });
});

describe("pickLinkedinContact", () => {
  const li = (id: string, title: string, p: Partial<MonacoContact> = {}): MonacoContact => ({
    id,
    title,
    linkedin_url: `linkedin.com/in/${id}`,
    do_not_contact: false,
    ...p,
  });

  it("prefers the exact titles in order, then the closest equivalent", () => {
    expect(pickLinkedinContact([li("a", "Head of Engineering"), li("b", "CTO")], none)?.id).toBe("b");
    expect(pickLinkedinContact([li("a", "Head of AI"), li("b", "VP of Engineering")], none)?.id).toBe("b");
    expect(pickLinkedinContact([li("a", "Co-founder & CTO")], none)?.id).toBe("a");
    expect(pickLinkedinContact([li("a", "Head of Engineering")], none)?.id).toBe("a");
    expect(pickLinkedinContact([li("a", "Account Executive")], none)).toBeNull();
  });

  it("never picks someone without LinkedIn, marked do-not-contact or opted out", () => {
    expect(pickLinkedinContact([li("a", "CTO", { linkedin_url: null })], none)).toBeNull();
    expect(pickLinkedinContact([li("a", "CTO", { do_not_contact: true })], none)).toBeNull();
    expect(pickLinkedinContact([li("a", "CTO")], new Set(["a"]))).toBeNull();
  });
});

describe("text helpers", () => {
  it("keeps the house style: no em or en dashes, one line, bounded", () => {
    expect(sdrText("A — B – C\nD")).toBe("A , B , C D");
    expect(sdrText("x".repeat(500), 10)).toHaveLength(10);
  });

  it("turns Monaco's exclusion reason into a code", () => {
    expect(exclusionCode({ reason: "Account in NURTURE" })).toBe("account_in_nurture");
    expect(exclusionCode(null)).toBe("excluded");
    expect(exclusionCode("CONTACT_HAS_ACTIVE_SEQUENCE")).toBe("contact_has_active_sequence");
  });

  it("matches company names loosely but not by substring", () => {
    expect(companyMatches("Pinecone Systems Inc", ["Pinecone"])).toBe(false);
    expect(companyMatches("Pinecone Inc.", ["Pinecone"])).toBe(true);
    expect(companyMatches("Exa AI", ["Exa"])).toBe(true);
    expect(companyMatches("Exabyte", ["Exa"])).toBe(false);
  });
});
