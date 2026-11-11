import { describe, expect, it } from "vitest";
import { houseModelLabel, newestInLine } from "./house-model-line";

const FLASH = /^deepseek-v(\d+(?:\.\d+)*)-flash$/;

describe("newestInLine", () => {
  it("moves to a newer release in the line", () => {
    expect(
      newestInLine("deepseek-v4-flash", FLASH, [
        "deepseek-v4-flash",
        "deepseek-v4.1-flash",
        "deepseek-v4-pro",
      ]),
    ).toBe("deepseek-v4.1-flash");
  });

  it("skips dated snapshots, experimental builds and batch variants", () => {
    expect(
      newestInLine("deepseek-v4-flash", FLASH, [
        "deepseek-v4-flash",
        "deepseek-v4.1-flash-1017",
        "deepseek-v4-flash-vision-exp",
        "deepseek-v5-flash:batch",
      ]),
    ).toBe("deepseek-v4-flash");
  });

  it("compares versions numerically, not as strings", () => {
    expect(
      newestInLine("deepseek-v4-flash", FLASH, [
        "deepseek-v4.9-flash",
        "deepseek-v4.10-flash",
      ]),
    ).toBe("deepseek-v4.10-flash");
  });

  it("never drops below the pinned model", () => {
    expect(
      newestInLine("deepseek-v4-flash", FLASH, ["deepseek-v3.2-flash"]),
    ).toBe("deepseek-v4-flash");
    expect(newestInLine("deepseek-v4-flash", FLASH, [])).toBe(
      "deepseek-v4-flash",
    );
  });
});

describe("houseModelLabel", () => {
  it("names native and OpenRouter ids", () => {
    expect(houseModelLabel("deepseek-v4.1-flash")).toBe("DeepSeek V4.1 Flash");
    expect(houseModelLabel("deepseek/deepseek-v4-pro")).toBe("DeepSeek V4 Pro");
    expect(houseModelLabel("kimi-k3")).toBe("Kimi K3");
    expect(houseModelLabel("moonshotai/kimi-k2.7-code-highspeed")).toBe(
      "Kimi K2.7 Code Highspeed",
    );
  });

  it("names the company GPT and Gemini lines", () => {
    expect(houseModelLabel("gpt-5.5")).toBe("GPT 5.5");
    expect(houseModelLabel("openai/gpt-5.4-mini")).toBe("GPT 5.4 Mini");
    expect(houseModelLabel("gemini-3.8-flash")).toBe("Gemini 3.8 Flash");
    expect(houseModelLabel("google/gemini-3.5-flash-lite")).toBe(
      "Gemini 3.5 Flash Lite",
    );
  });
});
