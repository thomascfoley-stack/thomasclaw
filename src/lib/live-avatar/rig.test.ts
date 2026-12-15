import { describe, expect, it } from "vitest";
import { avatarRigSchema, DEFAULT_RIG, fitRig, MAX_SWAYS } from "./rig";

describe("avatar rig", () => {
  it("starts from a rig that is valid as it is", () => {
    expect(avatarRigSchema.parse(DEFAULT_RIG)).toEqual(DEFAULT_RIG);
    expect(fitRig(DEFAULT_RIG)).toEqual(DEFAULT_RIG);
  });

  it("pulls a rig that strays back inside the picture and the limits", () => {
    const fitted = fitRig({
      head: { cx: 1.4, cy: -0.2, rx: 0.9, ry: 0 },
      eyes: [
        { cx: 0.3, cy: 0.4, rx: 0.05, ry: 0.03 },
        { cx: 0.7, cy: 0.4, rx: 0.05, ry: 0.03 },
        { cx: 0.5, cy: 0.2, rx: 0.05, ry: 0.03 },
      ],
      mouth: null,
      nose: { cx: Number.NaN, cy: 0.5, rx: 0.05, ry: 0.05 },
      sways: Array.from({ length: 9 }, () => ({
        label: "  ",
        cx: 0.5,
        cy: 0.1,
        rx: 0.2,
        ry: 0.1,
        ax: 2,
        ay: 0.2,
      })),
      energy: 7,
    });
    expect(fitted.head).toEqual({ cx: 1, cy: 0, rx: 0.6, ry: 0.005 });
    expect(fitted.eyes).toHaveLength(2);
    expect(fitted.mouth).toBeNull();
    expect(fitted.nose?.cx).toBe(0);
    expect(fitted.sways).toHaveLength(MAX_SWAYS);
    expect(fitted.sways[0]).toMatchObject({ label: "Part", ax: 1 });
    expect(fitted.energy).toBe(1.8);
    expect(avatarRigSchema.safeParse(fitted).success).toBe(true);
  });
});
