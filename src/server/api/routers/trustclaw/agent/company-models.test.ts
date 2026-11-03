import { describe, expect, it } from "vitest";
import {
  chooseClaudeKey,
  claudeKeySource,
  companyModelGate,
  companyRoute,
  isCompanyModel,
} from "./company-models";
import { newestInLine } from "./house-model-line";
import { COMPANY_MODEL_IDS } from "../createInstance.schema";

describe("chooseClaudeKey", () => {
  it("always uses a personal key when there is one", () => {
    for (const member of [true, false]) {
      expect(
        chooseClaudeKey({
          personalKey: "sk-ant-own",
          companyKey: "sk-ant-company",
          member,
        }),
      ).toEqual({ apiKey: "sk-ant-own", source: "personal" });
    }
  });

  it("falls back to the company key for a member without one", () => {
    expect(
      chooseClaudeKey({
        personalKey: null,
        companyKey: "sk-ant-company",
        member: true,
      }),
    ).toEqual({ apiKey: "sk-ant-company", source: "company" });
  });

  it("fails closed for a non-member without a key, company key or not", () => {
    expect(
      chooseClaudeKey({
        personalKey: null,
        companyKey: "sk-ant-company",
        member: false,
      }),
    ).toBeNull();
  });

  it("fails closed for a member when the company key isn't set", () => {
    expect(
      chooseClaudeKey({
        personalKey: null,
        companyKey: undefined,
        member: true,
      }),
    ).toBeNull();
    expect(
      chooseClaudeKey({ personalKey: null, companyKey: "", member: true }),
    ).toBeNull();
  });
});

describe("claudeKeySource", () => {
  it("matches chooseClaudeKey without the key itself", () => {
    expect(
      claudeKeySource({
        hasPersonalKey: true,
        companyKeySet: true,
        member: false,
      }),
    ).toBe("personal");
    expect(
      claudeKeySource({
        hasPersonalKey: false,
        companyKeySet: true,
        member: true,
      }),
    ).toBe("company");
    expect(
      claudeKeySource({
        hasPersonalKey: false,
        companyKeySet: true,
        member: false,
      }),
    ).toBeNull();
    expect(
      claudeKeySource({
        hasPersonalKey: false,
        companyKeySet: false,
        member: true,
      }),
    ).toBeNull();
  });
});

describe("companyModelGate", () => {
  it("lets a member use a configured slot", () => {
    expect(companyModelGate({ member: true, configured: true })).toBe("ok");
  });

  it("refuses a non-member before saying anything about keys", () => {
    expect(companyModelGate({ member: false, configured: true })).toBe(
      "not_member",
    );
    expect(companyModelGate({ member: false, configured: false })).toBe(
      "not_member",
    );
  });

  it("reports a member's slot with no key as not configured", () => {
    expect(companyModelGate({ member: true, configured: false })).toBe(
      "not_configured",
    );
  });
});

describe("isCompanyModel", () => {
  it("knows only the company slots", () => {
    for (const id of COMPANY_MODEL_IDS) expect(isCompanyModel(id)).toBe(true);
    expect(isCompanyModel("house/kimi-k3")).toBe(false);
    expect(isCompanyModel("openai/gpt-5.5")).toBe(false);
    expect(isCompanyModel("claude-opus-5-5")).toBe(false);
    expect(isCompanyModel("company/made-up")).toBe(false);
  });
});

describe("companyRoute", () => {
  const none = { openai: undefined, google: undefined, openrouter: undefined };

  it("prefers the provider's own key", () => {
    const keys = { openai: "sk-oai", google: "g-key", openrouter: "sk-or" };
    expect(companyRoute("company/gpt", keys)).toMatchObject({
      provider: "openai",
      apiKey: "sk-oai",
      modelsBaseURL: "https://api.openai.com/v1",
      pinnedModel: "gpt-5.5",
    });
    expect(companyRoute("company/gemini-flash-lite", keys)).toMatchObject({
      provider: "google",
      apiKey: "g-key",
      modelsBaseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
      pinnedModel: "gemini-3.5-flash-lite",
    });
  });

  it("falls back to OpenRouter when the provider key is missing", () => {
    expect(
      companyRoute("company/gemini-flash", { ...none, openrouter: "sk-or" }),
    ).toMatchObject({
      provider: "openrouter",
      apiKey: "sk-or",
      modelsBaseURL: "https://openrouter.ai/api/v1",
      pinnedModel: "google/gemini-3.6-flash",
    });
    expect(
      companyRoute("company/gpt-mini", {
        ...none,
        google: "g-key",
        openrouter: "sk-or",
      }),
    ).toMatchObject({
      provider: "openrouter",
      pinnedModel: "openai/gpt-5.4-mini",
    });
  });

  it("is null with no key that can serve the slot", () => {
    for (const id of COMPANY_MODEL_IDS) {
      expect(companyRoute(id, none)).toBeNull();
    }
    expect(
      companyRoute("company/gpt", { ...none, google: "g-key" }),
    ).toBeNull();
  });
});

// OpenRouter's live catalog on 2026-11-03 (the GPT and Gemini ids).
const OPENROUTER_IDS = [
  "openai/gpt-5",
  "openai/gpt-5-mini",
  "openai/gpt-5-nano",
  "openai/gpt-5.4",
  "openai/gpt-5.4-mini",
  "openai/gpt-5.4-mini:batch",
  "openai/gpt-5.4-nano",
  "openai/gpt-5.5",
  "openai/gpt-5.5-pro",
  "openai/gpt-5.5:batch",
  "openai/gpt-5.6-sol",
  "openai/gpt-5.6-terra-pro",
  "google/gemini-2.5-flash",
  "google/gemini-2.5-flash-lite",
  "google/gemini-2.5-pro",
  "google/gemini-3-flash-preview",
  "google/gemini-3.1-flash-lite",
  "google/gemini-3.1-flash-lite-preview",
  "google/gemini-3.5-flash",
  "google/gemini-3.5-flash-lite",
  "google/gemini-3.6-flash",
  "google/gemini-3.8-flash",
  "google/gemini-3.8-flash:batch",
  "google/gemini-4-argon",
];

describe("company lines", () => {
  const served = (id: (typeof COMPANY_MODEL_IDS)[number]) => {
    const route = companyRoute(id, {
      openai: undefined,
      google: undefined,
      openrouter: "sk-or",
    });
    if (!route) throw new Error(`no route for ${id}`);
    return newestInLine(route.pinnedModel, route.line, OPENROUTER_IDS);
  };

  it("follows each line to its newest plain release", () => {
    expect(served("company/gpt")).toBe("openai/gpt-5.5");
    expect(served("company/gpt-mini")).toBe("openai/gpt-5.4-mini");
    expect(served("company/gemini-flash")).toBe("google/gemini-3.8-flash");
    expect(served("company/gemini-flash-lite")).toBe(
      "google/gemini-3.5-flash-lite",
    );
  });

  it("never matches pro, named, preview or batch variants of another line", () => {
    const route = companyRoute("company/gpt", {
      openai: "sk-oai",
      google: undefined,
      openrouter: undefined,
    });
    expect(route).not.toBeNull();
    if (!route) return;
    for (const id of [
      "gpt-5.5-pro",
      "gpt-5.6-sol",
      "gpt-5.5-2026-04-23",
      "gpt-5.4-mini",
      "gpt-5.1-chat-latest",
    ]) {
      expect(route.line.test(id)).toBe(false);
    }
    expect(route.line.test("gpt-6")).toBe(true);
  });
});
