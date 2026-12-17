import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RIG, type AvatarRig } from "~/lib/live-avatar/rig";
import type { Picture } from "~/lib/live-avatar/snap";

const SIDE = 256;
const eye = (cx: number) => ({ cx, cy: 0.45, rx: 0.05, ry: 0.07 });
const RIG: AvatarRig = {
  ...DEFAULT_RIG,
  eyes: [eye(0.39), eye(0.61)],
  mouth: { cx: 0.5, cy: 0.72, rx: 0.1, ry: 0.06 },
  sways: [],
};

// Two dark eyes and a dark mouth, all a little off their marks.
function picture(): Picture {
  const pixels = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let i = 0; i < SIDE * SIDE; i += 1) {
    const u = (i % SIDE) / SIDE;
    const v = Math.floor(i / SIDE) / SIDE;
    const dark =
      [0.4, 0.6].some((cx) => Math.hypot(u - cx, (v - 0.45) / 1.7) < 0.04) ||
      (Math.hypot(u - 0.5, v - 0.68) < 0.09 && v > 0.68);
    pixels.set(dark ? [30, 22, 20, 255] : [235, 190, 150, 255], i * 4);
  }
  return { pixels, side: SIDE };
}
const fit = async () => {
  const { fitAway } = await import("./fit-away");
  return fitAway(RIG, picture(), () => false, { ...RIG, mouth: null });
};

describe("fitAway", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it("fits the parts that aren't in place yet, off the page", async () => {
    // The worker's own file, which gets copies of everything as in a browser.
    const self = { postMessage: vi.fn(), onmessage: (_: object) => undefined };
    vi.stubGlobal("self", self);
    const asked = vi.fn();
    class Stand {
      onmessage?: (event: object) => void;
      constructor() {
        self.postMessage = vi.fn((data: object) =>
          this.onmessage?.({ data: structuredClone(data) }),
        );
      }
      postMessage(data: object) {
        asked();
        self.onmessage({ data: structuredClone(data) });
      }
    }
    vi.stubGlobal("Worker", Stand);
    await import("./fit-worker");
    const { rig, fitted } = await fit();
    expect(asked).toHaveBeenCalledOnce();
    expect(fitted).toEqual([{ kind: "mouth" }]);
    expect(rig.mouth!.outline).toBeDefined();
    expect(rig.eyes).toEqual(RIG.eyes);
  });

  it("does it in the page where there is no worker", async () => {
    const { fitted } = await fit();
    expect(fitted).toEqual([{ kind: "mouth" }]);
  });
});
