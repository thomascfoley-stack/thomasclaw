import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RIG } from "~/lib/live-avatar/rig";
import { findFace, type FoundFace } from "./avatar-find-face";
import type { Frame } from "./avatar-frame";
import type { Photo } from "./avatar-upload";

// Pictures are named after the square they were cut from.
vi.mock("./avatar-upload", () => ({
  cutPhoto: (_: unknown, { x, y, side }: Frame) =>
    [x, y, side].map(Math.round).join(),
}));

const PHOTO = { width: 1600, height: 900 } as Photo;
const NONE = { found: false, needsKey: false, rig: DEFAULT_RIG };
const at = (cx: number, cy: number, r: number): FoundFace => ({
  found: true,
  needsKey: false,
  rig: { ...DEFAULT_RIG, head: { cx, cy, rx: r, ry: r }, sways: [] },
});

describe("finding the face in a photo", () => {
  it("looks once at a photo that is framed well", async () => {
    const look = vi.fn().mockResolvedValue(at(0.5, 0.5, 0.35));
    const found = await findFace(PHOTO, look);
    expect(found.image).toBe("350,0,900");
    expect(look).toHaveBeenCalledTimes(1);
  });

  it("looks at all of a photo when the middle has no face, then up close", async () => {
    const close = at(0.5, 0.5, 0.3);
    const look = vi
      .fn()
      .mockResolvedValueOnce(NONE)
      .mockResolvedValueOnce(at(0.1, 0.5, 0.05))
      .mockResolvedValueOnce(close);
    const found = await findFace(PHOTO, look);
    expect(look.mock.calls[1]).toEqual(["0,-350,1600"]);
    expect(look.mock.calls[2]).toEqual([found.image]);
    expect(found.found).toBe(true);
    expect(found.rig).toEqual(close.rig);
    expect(found.frame.side).toBeLessThan(300);
  });

  it("keeps the first marks when the second look fails", async () => {
    const look = vi
      .fn()
      .mockResolvedValueOnce(at(0.5, 0.5, 0.1))
      .mockRejectedValueOnce(new Error("busy"));
    const found = await findFace(PHOTO, look);
    expect(found.found).toBe(true);
    expect(found.rig.head.rx).toBeGreaterThan(0.25);
    expect(found.rig.head.cx).toBeCloseTo(0.5);
  });

  it("stays with the middle when there is no face, or no key to look with", async () => {
    const look = vi.fn().mockResolvedValue(NONE);
    expect((await findFace(PHOTO, look)).image).toBe("350,0,900");
    expect(look).toHaveBeenCalledTimes(2);
    const keyless = vi.fn().mockResolvedValue({ ...NONE, needsKey: true });
    expect((await findFace(PHOTO, keyless)).needsKey).toBe(true);
    expect(keyless).toHaveBeenCalledTimes(1);
  });

  it("doesn't ask again when the model can't see, or the request failed", async () => {
    for (const why of [{ cantSee: true }, { failed: true }]) {
      const look = vi.fn().mockResolvedValue({ ...NONE, ...why });
      expect(await findFace(PHOTO, look)).toMatchObject(why);
      expect(look).toHaveBeenCalledTimes(1);
    }
  });
});
