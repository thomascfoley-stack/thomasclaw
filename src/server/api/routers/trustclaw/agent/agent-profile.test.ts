import { describe, expect, it } from "vitest";
import {
  AGENT_PROFILE_ENTITY,
  PROFILE_MAX_CHARS,
  PROFILE_REFRESH_MS,
  agentIdFromProfileId,
  agentProfileHydraId,
  buildProfilePrompt,
  cleanProfile,
  fallbackProfile,
  profileInputsHash,
  profileRefreshDue,
  profileTextFromChunk,
  profilesFromHits,
  renderProfileDocument,
  type ProfileMaterial,
} from "./agent-profile";

const inputs = {
  name: "Finance",
  role: "Bookkeeper",
  instructions: "Own invoices and the Stripe inbox.",
  bucket: "finance",
};
const material: ProfileMaterial = {
  ...inputs,
  memories: ["Acme pays net 30.", "Stripe payouts land on Tuesdays."],
  recentWork: ["Chased the Acme invoice."],
  jobs: ["Every Monday, list overdue invoices."],
};
const now = new Date("2026-11-10T12:00:00Z");

describe("profile ids", () => {
  it("map one document to one agent and back", () => {
    expect(agentProfileHydraId("c1")).toBe("agentprofile_c1");
    expect(agentIdFromProfileId("agentprofile_c1")).toBe("c1");
    expect(agentIdFromProfileId("agx_c1_2")).toBeNull();
    expect(agentIdFromProfileId("agentprofile_")).toBeNull();
    expect(agentIdFromProfileId(undefined)).toBeNull();
  });
});

describe("profileInputsHash", () => {
  it("changes with the name, role, instructions or bucket, and only then", () => {
    const base = profileInputsHash(inputs);
    expect(profileInputsHash({ ...inputs })).toBe(base);
    expect(
      profileInputsHash({
        ...inputs,
        instructions: " Own invoices and the Stripe inbox. ",
      }),
    ).toBe(base);
    expect(profileInputsHash({ ...inputs, name: "Finance 2" })).not.toBe(base);
    expect(profileInputsHash({ ...inputs, role: null })).not.toBe(base);
    expect(
      profileInputsHash({ ...inputs, instructions: "Own payroll." }),
    ).not.toBe(base);
    expect(profileInputsHash({ ...inputs, bucket: "general" })).not.toBe(base);
  });
});

describe("profileRefreshDue", () => {
  const hash = profileInputsHash(inputs);
  const at = (msAgo: number) => new Date(now.getTime() - msAgo);

  it("writes a first profile", () => {
    expect(profileRefreshDue(null, hash, now)).toBe("new");
  });

  it("rewrites at once when the instructions changed", () => {
    expect(
      profileRefreshDue(
        { inputsHash: "old", refreshedAt: at(1000) },
        hash,
        now,
      ),
    ).toBe("changed");
  });

  it("otherwise rewrites at most once a day", () => {
    expect(
      profileRefreshDue(
        { inputsHash: hash, refreshedAt: at(PROFILE_REFRESH_MS - 1) },
        hash,
        now,
      ),
    ).toBeNull();
    expect(
      profileRefreshDue(
        { inputsHash: hash, refreshedAt: at(PROFILE_REFRESH_MS) },
        hash,
        now,
      ),
    ).toBe("daily");
  });
});

describe("the profile's text", () => {
  it("gives the model the instructions, the bucket's memories and recent work", () => {
    const prompt = buildProfilePrompt(material);
    expect(prompt).toContain("Agent: Finance, Bookkeeper");
    expect(prompt).toContain("Own invoices and the Stripe inbox.");
    expect(prompt).toContain("- Acme pays net 30.");
    expect(prompt).toContain("- Chased the Acme invoice.");
    expect(prompt).toContain("- Every Monday, list overdue invoices.");
  });

  it("leaves out sections it has nothing for", () => {
    const prompt = buildProfilePrompt({
      ...material,
      instructions: null,
      memories: [],
      recentWork: [],
      jobs: [],
    });
    expect(prompt).toContain("Standing instructions: none");
    expect(prompt).not.toContain("From its memory bucket");
    expect(prompt).not.toContain("Recent work");
  });

  it("strips formatting a model adds and bounds the length", () => {
    expect(cleanProfile('```\n"**Finance** owns invoices."\n```')).toBe(
      "Finance owns invoices.",
    );
    expect(cleanProfile("# Profile\n- Finance owns invoices.")).toBe(
      "Profile Finance owns invoices.",
    );
    expect(cleanProfile("p".repeat(5000)).length).toBe(PROFILE_MAX_CHARS);
  });

  it("stitches a plain profile when no model is available", () => {
    const profile = fallbackProfile(material);
    expect(profile).toContain("Finance, Bookkeeper.");
    expect(profile).toContain("Own invoices and the Stripe inbox.");
    expect(profile).toContain("Runs: Every Monday, list overdue invoices.");
    expect(profile).toContain("Knows: Acme pays net 30.");
    expect(
      fallbackProfile({
        name: "Scout",
        role: null,
        instructions: null,
        bucket: "general",
        memories: [],
        recentWork: [],
        jobs: [],
      }),
    ).toBe("Scout.");
  });
});

describe("the profile document", () => {
  const doc = renderProfileDocument({
    conversationId: "c1",
    name: "Finance",
    role: "Bookkeeper",
    profile: "Finance owns invoices and the Stripe inbox.",
    at: now,
  });

  it("has one stable id per agent and says what it is", () => {
    expect(doc.id).toBe("agentprofile_c1");
    expect(doc.type).toBe("agent_profile");
    expect(doc.additionalMetadata).toMatchObject({
      entity: AGENT_PROFILE_ENTITY,
      agent: "c1",
    });
  });

  it("reads back as just the profile", () => {
    expect(profileTextFromChunk(doc.text)).toBe(
      "Finance owns invoices and the Stripe inbox.",
    );
    expect(
      profileTextFromChunk("Agent profile for Finance, updated 2026-11-10."),
    ).toBe("");
    expect(profileTextFromChunk("  A chunk without the header.  ")).toBe(
      "A chunk without the header.",
    );
  });
});

describe("profilesFromHits", () => {
  it("keeps one profile per agent, from profile documents only", () => {
    const profiles = profilesFromHits([
      {
        content: "Finance owns invoices.",
        sourceId: "agentprofile_c1",
        relevance: 0.9,
      },
      {
        content: "A later chunk.",
        sourceId: "agentprofile_c1",
        relevance: 0.4,
      },
      {
        content: "Scout answered Atlas.",
        sourceId: "agx_c2_1",
        relevance: 0.99,
      },
      {
        content:
          "Agent profile for Legal, updated 2026-11-10.\nLegal reviews contracts.",
        sourceId: "agentprofile_c3",
      },
      {
        content: "Agent profile for Empty, updated 2026-11-10.",
        sourceId: "agentprofile_c4",
      },
    ]);
    expect([...profiles.keys()]).toEqual(["c1", "c3"]);
    expect(profiles.get("c1")).toEqual({
      text: "Finance owns invoices.",
      relevance: 0.9,
    });
    expect(profiles.get("c3")).toEqual({
      text: "Legal reviews contracts.",
      relevance: null,
    });
  });
});
