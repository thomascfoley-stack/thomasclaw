import { describe, expect, it } from "vitest";
import { poseAt, type PoseInput } from "./pose";

const base: PoseInput = {
  time: 0,
  mood: "idle",
  look: null,
  beaming: false,
  sways: 2,
  energy: 1,
};
const at = (input: Partial<PoseInput>) => poseAt({ ...base, ...input });

describe("avatar pose", () => {
  it("blinks both eyes for a moment, and twice in a row later on", () => {
    expect(at({ time: 1 }).blink).toEqual([0, 0]);
    expect(at({ time: 3.06 }).blink).toEqual([1, 1]);
    expect(at({ time: 3.4 }).blink).toEqual([0, 0]);
    expect(at({ time: 5.7 }).blink[0]).toBe(1);
    expect(at({ time: 5.9 }).blink[0]).toBeLessThan(0.5);
    expect(at({ time: 6.05 }).blink[0]).toBe(1);
  });

  it("glances away and comes back", () => {
    expect(at({ time: 0.5 }).gazeX).toBe(0);
    expect(at({ time: 2.2 }).gazeX).toBeLessThan(-0.7);
    expect(at({ time: 6 }).gazeX).toBeGreaterThan(0.6);
    expect(at({ time: 6 }).gazeY).toBeLessThan(-0.3);
  });

  it("smiles a little at rest and fully every so often", () => {
    expect(at({ time: 1 }).smile).toBeCloseTo(0.12);
    expect(at({ time: 12.5 }).smile).toBeCloseTo(1);
    expect(at({ time: 12.5 }).open).toBeGreaterThan(0.4);
  });

  it("looks at the pointer with its eyes and its head", () => {
    const pose = at({ time: 2.2, look: { x: 1, y: -0.5 } });
    expect(pose.gazeX).toBe(1);
    expect(pose.gazeY).toBe(-0.5);
    expect(pose.turnX).toBeCloseTo(0.9);
  });

  it("beams when pointed at, whatever its mood", () => {
    for (const mood of ["idle", "working", "alert"] as const) {
      const pose = at({ time: 1, mood, beaming: true });
      expect(pose.smile).toBe(1);
      expect(pose.blink[0]).toBeGreaterThanOrEqual(0);
    }
  });

  it("reads along a line while its agent works", () => {
    const left = at({ time: 1.35, mood: "working" });
    const right = at({ time: 0.45, mood: "working" });
    expect(left.gazeX).toBeLessThan(-0.7);
    expect(right.gazeX).toBeGreaterThan(0.7);
    expect(left.gazeY).toBeGreaterThan(0.5);
    expect(left.brow).toBeLessThan(0);
    expect(at({ time: 12.5, mood: "working" }).smile).toBeLessThan(0.1);
  });

  it("goes wide-eyed and open-mouthed when its agent needs the user", () => {
    const pose = at({ time: 1, mood: "alert" });
    expect(pose.blink[0]).toBeLessThan(0);
    expect(pose.open).toBeGreaterThan(0.8);
    expect(pose.brow).toBe(1);
    expect(at({ time: 3.06, mood: "alert" }).blink[0]).toBe(1);
  });

  it("sways each part on its own, more with more energy and within limits", () => {
    const calm = at({ time: 4, energy: 0.3 });
    const lively = at({ time: 4, energy: 1.8 });
    expect(calm.sways).toHaveLength(2);
    expect(calm.sways[0]).not.toBe(calm.sways[1]);
    expect(Math.abs(lively.sways[0] ?? 0)).toBeGreaterThan(
      Math.abs(calm.sways[0] ?? 0),
    );
    for (let time = 0; time < 40; time += 0.37) {
      const pose = at({ time, energy: 1.8 });
      expect(Math.abs(pose.turnX)).toBeLessThanOrEqual(1);
      expect(pose.sways.every((value) => Math.abs(value) <= 1)).toBe(true);
    }
  });

  it("waves a raised hand hello, and keeps waving when the user is needed", () => {
    const reach = (input: Partial<PoseInput>, from: number, to: number) => {
      let most = 0;
      for (let time = from; time < to; time += 0.05)
        most = Math.max(most, Math.abs(at({ ...input, time }).sways[0] ?? 0));
      return most;
    };
    const raised = { sways: 1, waves: [1] };
    expect(reach(raised, 0, 3)).toBeLessThan(0.2);
    expect(reach(raised, 4, 6)).toBeGreaterThan(0.8);
    expect(reach({ ...raised, mood: "alert" }, 0, 3)).toBeGreaterThan(0.8);
    expect(reach({ ...raised, beaming: true }, 0, 3)).toBeGreaterThan(0.8);
    expect(reach({ sways: 1, waves: [0.35] }, 4, 6)).toBeLessThan(0.5);
  });
});
