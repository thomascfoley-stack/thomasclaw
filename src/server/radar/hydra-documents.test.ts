import { describe, expect, it } from "vitest";
import {
  actionDocument,
  ceoLeadDocument,
  companyDocument,
  competitorDocument,
  radarHydraId,
  signalDocument,
  type RadarLookup,
} from "./hydra-documents";

// How Radar rows read once they are HydraDB documents: prose that names the
// rep, the competitor, the author and the account (so the graph links
// them), the post text, the verdict, and short tags for exact filters.

const lookup: RadarLookup = {
  competitorName: (id) => (id === "comp_1" ? "Pinecone" : null),
  repName: (id) => (id === "rep_1" ? "Jane Doe" : null),
  companyName: (id) => (id === "company_1" ? "Acme Example" : null),
  personName: (id) => (id === "person_1" ? "Sam Author" : null),
};

const at = new Date("2026-10-20T10:00:00Z");

describe("signalDocument", () => {
  it("names everyone involved, keeps the post text and the verdict", () => {
    const doc = signalDocument(
      {
        id: "sig_1",
        repId: "rep_1",
        competitorId: "comp_1",
        kind: "comment",
        reactionType: null,
        reactionTarget: null,
        repIsCeo: false,
        postUrl: "https://www.linkedin.com/posts/x",
        postText: "We are rebuilding our vector search stack.",
        commentText: "Happy to compare notes!",
        postedAt: at,
        actedAt: at,
        isBaseline: false,
        authorType: "profile",
        authorPersonId: "person_1",
        authorName: "Sam Author",
        authorHeadline: "VP Engineering",
        companyId: "company_1",
        status: "ready",
        excludedReason: null,
        qualityVerdict: "signal",
        qualityReason: "Technical buyer discussing a migration",
        qualityStrength: 3,
        updatedAt: at,
      },
      lookup,
    );
    expect(doc.id).toBe(radarHydraId("signal", "sig_1"));
    expect(doc.type).toBe("radar_signal");
    expect(doc.title).toBe(
      "Jane Doe (Pinecone) commented on Sam Author's post at Acme Example",
    );
    expect(doc.text).toContain(
      "Jane Doe of Pinecone commented on a LinkedIn post by Sam Author at Acme Example on 2026-10-20",
    );
    expect(doc.text).toContain("rebuilding our vector search stack");
    expect(doc.text).toContain("Jane Doe's comment: Happy to compare notes!");
    expect(doc.text).toContain(
      "Counted as a buying signal, strength 3/3: Technical buyer discussing a migration",
    );
    expect(doc.additionalMetadata).toEqual({
      entity: "signal",
      competitor: "Pinecone",
      company: "Acme Example",
      kind: "comment",
      status: "ready",
      verdict: "signal",
      day: "2026-10-20",
    });
  });

  it("explains an excluded row instead of counting it", () => {
    const doc = signalDocument(
      {
        id: "sig_2",
        repId: "rep_1",
        competitorId: "comp_1",
        kind: "reaction",
        reactionType: "like",
        reactionTarget: "post",
        repIsCeo: true,
        postUrl: "https://www.linkedin.com/posts/y",
        postText: null,
        commentText: null,
        postedAt: null,
        actedAt: at,
        isBaseline: true,
        authorType: "profile",
        authorPersonId: null,
        authorName: "Someone",
        authorHeadline: null,
        companyId: null,
        status: "excluded",
        excludedReason: "noise_congrats",
        qualityVerdict: "noise",
        qualityReason: "Congratulating a job change",
        qualityStrength: null,
        updatedAt: at,
      },
      lookup,
    );
    expect(doc.text).toContain("Jane Doe, CEO of Pinecone liked a LinkedIn post by Someone on 2026-10-20 (baseline load)");
    expect(doc.text).toContain("Not counted: Noise: congrats (Congratulating a job change)");
    expect(doc.additionalMetadata?.company).toBeUndefined();
  });
});

describe("competitorDocument", () => {
  it("carries the categories, notes and paused state in the text and tags", () => {
    const doc = competitorDocument(
      {
        id: "comp_1",
        name: "Neo4j",
        slug: "neo4j",
        linkedinUrl: "https://www.linkedin.com/company/neo4j",
        aliases: ["neo4j"],
        active: false,
        notes: "Graph incumbent",
        updatedAt: at,
      },
      ["Graph Database", "Incumbent"],
    );
    expect(doc.id).toBe(radarHydraId("competitor", "comp_1"));
    expect(doc.text).toContain("(paused: not scanned)");
    expect(doc.text).toContain("Category: Graph Database, Incumbent.");
    expect(doc.text).toContain("Notes: Graph incumbent");
    expect(doc.additionalMetadata).toMatchObject({
      entity: "competitor",
      slug: "neo4j",
      categories: "Graph Database, Incumbent",
    });
    const plain = competitorDocument({
      id: "comp_2",
      name: "Pinecone",
      slug: "pinecone",
      linkedinUrl: "https://www.linkedin.com/company/pinecone-io",
      aliases: [],
      active: true,
      notes: null,
      updatedAt: at,
    });
    expect(plain.text).not.toContain("Category:");
    expect(plain.additionalMetadata).not.toHaveProperty("categories");
  });
});

describe("companyDocument", () => {
  it("reads as an account with its tier, competitors and triage", () => {
    const doc = companyDocument({
      id: "company_1",
      name: "Acme Example",
      linkedinUrl: "https://www.linkedin.com/company/acme",
      domain: "acme.example",
      excludedAs: null,
      competitorId: null,
      icpFit: 80,
      icpFitSource: "manual",
      tier: "super",
      previousTier: "hot",
      tierReason: "Pinecone CEO + AE Jane D. engaged here",
      tierChangedAt: at,
      competitors30d: ["Pinecone", "Qdrant"],
      people30d: 3,
      signals30d: 5,
      icpBuyers30d: 1,
      hasIcpBuyer: true,
      firstSignalAt: new Date("2026-10-01T00:00:00Z"),
      lastSignalAt: at,
      triageStatus: "snoozed",
      snoozedUntil: new Date("2026-10-27T00:00:00Z"),
      ownerEmail: "me@hydradb.com",
      markedAs: "in_crm",
      markedAt: at,
      markedByEmail: "me@hydradb.com",
      markNote: "Deal open in HubSpot",
      updatedAt: at,
    });
    expect(doc.text).toContain(
      "Marked In CRM by me@hydradb.com on 2026-10-20: Deal open in HubSpot.",
    );
    expect(doc.title).toBe("Account: Acme Example (Super)");
    expect(doc.text).toContain("Tier: Super - Pinecone CEO + AE Jane D. engaged here (was Hot until 2026-10-20)");
    expect(doc.text).toContain("Competitors engaged here in the last 30 days: Pinecone, Qdrant (5 signals on 3 people, 1 ICP buyers)");
    expect(doc.text).toContain("ICP fit 80/100 (manual)");
    expect(doc.text).toContain("Triage: snoozed until 2026-10-27");
    expect(doc.text).toContain("Owner: me@hydradb.com");
    expect(doc.additionalMetadata).toMatchObject({
      entity: "company",
      tier: "super",
      triage: "snoozed",
      owner: "me@hydradb.com",
    });
  });
});

describe("ceoLeadDocument", () => {
  it("tells the CEO story with the corroboration", () => {
    const doc = ceoLeadDocument(
      {
        id: "lead_1",
        competitorId: "comp_1",
        companyId: "company_1",
        ceoRepId: "rep_1",
        ceoActedAt: at,
        status: "corroborated",
        statusChangedAt: at,
        firstSeenAt: at,
        expiresAt: new Date("2026-11-19T10:00:00Z"),
        digAttempts: 1,
        digSkipReason: null,
        repsChecked: 4,
        corroboratingSignalIds: ["sig_1", "sig_3"],
        corroboratedAt: at,
        tierReason: "Pinecone CEO + AE Jane D. engaged here",
        updatedAt: at,
      },
      lookup,
    );
    expect(doc.title).toBe("CEO lead: Pinecone at Acme Example (Confirmed)");
    expect(doc.text).toContain("Pinecone's CEO Jane Doe engaged with someone at Acme Example on 2026-10-20");
    expect(doc.text).toContain("Corroborated on 2026-10-20 by 2 other engagement(s): Pinecone CEO + AE Jane D. engaged here");
    expect(doc.text).toContain("Dug 1 time(s).");
  });
});

describe("actionDocument", () => {
  it("includes the draft body so it is searchable", () => {
    const doc = actionDocument(
      {
        id: "act_1",
        companyId: "company_1",
        personId: "person_1",
        kind: "email_draft",
        status: "draft",
        payload: {
          to: null,
          subject: "Your vector search migration",
          body: "Saw your post about rebuilding search.",
          rationale: "Answers the post directly",
        },
        summary: "Email draft to Sam Author",
        actorEmail: "me@hydradb.com",
        createdAt: at,
        sentAt: null,
        error: null,
        updatedAt: at,
      },
      lookup,
    );
    expect(doc.title).toBe("Email draft for Acme Example: Email draft to Sam Author");
    expect(doc.text).toContain("me@hydradb.com has a pending email draft for the account Acme Example about Sam Author on 2026-10-20");
    expect(doc.text).toContain("Subject: Your vector search migration");
    expect(doc.text).toContain("Saw your post about rebuilding search.");
    expect(doc.text).toContain("Why: Answers the post directly");
    expect(doc.additionalMetadata).toMatchObject({
      entity: "action",
      kind: "email_draft",
      status: "draft",
      actor: "me@hydradb.com",
    });
  });

  it("renders a note's text", () => {
    const doc = actionDocument(
      {
        id: "act_2",
        companyId: "company_1",
        personId: null,
        kind: "note",
        status: "done_manually",
        payload: { text: "Spoke to their CTO at the conference." },
        summary: "Spoke to their CTO at the conference.",
        actorEmail: "me@hydradb.com",
        createdAt: at,
        sentAt: at,
        error: null,
        updatedAt: at,
      },
      lookup,
    );
    expect(doc.text).toContain("me@hydradb.com recorded a note for the account Acme Example on 2026-10-20");
    expect(doc.text).toContain("Spoke to their CTO at the conference.");
  });
});
