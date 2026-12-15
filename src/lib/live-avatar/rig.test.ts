import { describe, expect, it } from "vitest";
import {
  avatarRigSchema,
  cutOrder,
  DEFAULT_RIG,
  fitRig,
  MAX_SWAYS,
  wavesOf,
  type AvatarRig,
} from "./rig";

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

  it("keeps a drawn outline, tidied, and takes the part's place from it", () => {
    const nose = {
      cx: 0.1,
      cy: 0.1,
      rx: 0.5,
      ry: 0.5,
      outline: [
        [0.123456, 0.2, 0.3, 0.2, 0.3, 1.4],
        [0.5, 0.5],
      ],
    };
    const fitted = fitRig({ ...DEFAULT_RIG, nose });
    expect(fitted.nose?.outline).toEqual([[0.1235, 0.2, 0.3, 0.2, 0.3, 1]]);
    expect(fitted.nose?.cy).toBeCloseTo(0.6);
    expect(avatarRigSchema.parse(fitted)).toEqual(fitted);
  });

  it("stacks hair behind the nose and hands in front of it", () => {
    const outline = [[0.1, 0.1, 0.2, 0.1, 0.2, 0.2]];
    const oval = { cx: 0.15, cy: 0.15, rx: 0.05, ry: 0.05, outline };
    const rig: AvatarRig = {
      ...DEFAULT_RIG,
      nose: oval,
      sways: [
        { ...oval, label: "Hand", hand: true, ax: 0.1, ay: 0.4 },
        { ...oval, label: "Hair", ax: 0.1, ay: 0.1 },
        { ...oval, outline: undefined, label: "Ear", ax: 0.1, ay: 0.1 },
      ],
    };
    expect(cutOrder(rig)).toEqual([
      { kind: "sway", index: 1 },
      { kind: "nose" },
      { kind: "sway", index: 0 },
    ]);
    expect(wavesOf(rig)).toEqual([1, 0, 0]);
    expect(fitRig(rig).sways[0]?.hand).toBe(true);
  });
});
