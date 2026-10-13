import { describe, expect, it } from "vitest";
import { updateSettingsInput } from "./updateSettings.schema";

describe("updateSettingsInput.scanDays", () => {
  it("accepts one day, the default three, or all seven (daily)", () => {
    for (const scanDays of [
      ["wed"],
      ["mon", "wed", "fri"],
      ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
    ]) {
      expect(updateSettingsInput.safeParse({ scanDays }).success).toBe(true);
    }
  });

  it("rejects an empty list: at least one scan day", () => {
    const res = updateSettingsInput.safeParse({ scanDays: [] });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.message).toBe("Pick at least one scan day");
  });

  it("rejects unknown codes and duplicates", () => {
    expect(
      updateSettingsInput.safeParse({ scanDays: ["monday"] }).success,
    ).toBe(false);
    expect(updateSettingsInput.safeParse({ scanDays: ["Mon"] }).success).toBe(
      false,
    );
    expect(
      updateSettingsInput.safeParse({ scanDays: ["mon", "mon"] }).success,
    ).toBe(false);
  });

  it("is optional like every other field", () => {
    expect(updateSettingsInput.safeParse({ scanBudgetUsd: 5 }).success).toBe(
      true,
    );
  });
});
