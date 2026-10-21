import { describe, expect, it } from "vitest";
import { deviceCodeFormInput } from "./device-approval.schema";

describe("deviceCodeFormInput", () => {
  it("normalises the code the app shows", () => {
    expect(deviceCodeFormInput.parse({ code: " abcd-ef23 " })).toEqual({
      code: "ABCDEF23",
    });
  });

  it("rejects codes outside Better Auth's alphabet or length", () => {
    expect(deviceCodeFormInput.safeParse({ code: "ABCDEF2" }).success).toBe(
      false,
    );
    expect(deviceCodeFormInput.safeParse({ code: "ABCDEF01" }).success).toBe(
      false,
    );
    expect(deviceCodeFormInput.safeParse({ code: "ABCDEFIO" }).success).toBe(
      false,
    );
  });
});
