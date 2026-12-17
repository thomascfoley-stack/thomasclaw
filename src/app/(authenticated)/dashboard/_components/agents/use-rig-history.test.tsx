// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEFAULT_RIG, type AvatarRig, type Sway } from "~/lib/live-avatar/rig";
import { useRigHistory } from "./use-rig-history";

const oval = (cx: number) => ({ cx, cy: 0.5, rx: 0.1, ry: 0.1 });
const rig = (mouth: number, nose: number): AvatarRig => ({
  ...DEFAULT_RIG,
  mouth: oval(mouth),
  nose: oval(nose),
  sways: [],
});
const seen = ({ mouth, nose }: AvatarRig) => [mouth?.cx, nose?.cx];

function history(start: AvatarRig) {
  const { result } = renderHook(() => useRigHistory(start));
  type Own = typeof result.current;
  return {
    get now() {
      return seen(result.current.rig);
    },
    get rig() {
      return result.current.rig;
    },
    get undoesLook() {
      return result.current.undoesLook;
    },
    do: (act_: (own: Own) => void) => act(() => act_(result.current)),
    change: (next: AvatarRig) =>
      act(() => {
        result.current.mark();
        result.current.setRig(next);
      }),
  };
}

describe("useRigHistory", () => {
  it("improves what the user hasn't touched, also behind their changes", () => {
    const own = history(rig(0.1, 0.1));
    own.change(rig(0.9, 0.1));
    own.do(({ improve }) => improve(rig(0.2, 0.2)));
    expect(own.now).toEqual([0.9, 0.2]);
    own.do(({ undo }) => undo());
    expect(own.now).toEqual([0.2, 0.2]);

    // Better still, as if the first ones had never been there.
    own.do(({ improve }) => improve(rig(0.3, 0.3)));
    expect(own.now).toEqual([0.3, 0.3]);
  });

  it("can undo a look that changed nothing until the better marks came", () => {
    const own = history(rig(0.1, 0.1));
    own.do(({ settle }) => settle(rig(0.1, 0.1), false));
    own.change(rig(0.9, 0.1));
    own.do(({ improve }) => improve(rig(0.2, 0.2)));
    own.do(({ improve }) => improve(rig(0.3, 0.3)));
    expect(own.now).toEqual([0.9, 0.3]);
    own.do(({ undo }) => undo());
    expect(own.now).toEqual([0.3, 0.3]);
    expect(own.undoesLook).toBe(true);
    own.do(({ undo }) => undo());
    expect(own.now).toEqual([0.1, 0.1]);
  });

  it("leaves the rig alone once the look has been undone", () => {
    const own = history(rig(0.1, 0.1));
    own.change(rig(0.2, 0.2));
    own.do(({ settle }) => settle(rig(0.2, 0.2), true));
    own.change(rig(0.9, 0.2));
    expect(own.undoesLook).toBe(false);
    own.do(({ undo }) => undo());
    expect(own.undoesLook).toBe(true);
    own.do(({ undo }) => undo());
    own.do(({ improve }) => improve(rig(0.3, 0.3)));
    expect(own.now).toEqual([0.1, 0.1]);
  });

  it("leaves off what the user took off, also when the first marks lack it too", () => {
    const at = (x: number): Sway => ({ ...oval(x), ax: x, ay: 0.6, label: "" });
    const own = history({ ...rig(0.1, 0.1), sways: [at(0.2), at(0.8)] });
    const eye = own.rig.eyes[0]!;
    own.change({ ...own.rig, mouth: null, eyes: [eye], sways: [at(0.8)] });
    const less = { ...rig(0.2, 0.2), mouth: null, eyes: [eye], sways: [] };
    own.do(({ improve }) => improve(less));
    own.do(({ improve }) =>
      improve({ ...rig(0.3, 0.3), sways: [at(0.2), at(0.8)] }),
    );
    expect(own.now).toEqual([undefined, 0.3]);
    expect(own.rig.eyes).toEqual([eye]);
    expect(own.rig.sways).toEqual([at(0.8)]);

    own.do(({ undo }) => undo());
    expect(own.now).toEqual([0.3, 0.3]);
    expect(own.rig.eyes).toHaveLength(2);
    expect(own.rig.sways).toHaveLength(2);
  });

  it("knows which step is which after dropping the oldest ones", () => {
    const own = history(rig(0.1, 0.1));
    own.do(({ settle }) => settle(rig(0.1, 0.1), true));
    for (let i = 0; i < 60; i += 1) own.change(rig(i + 1, 0.1));
    own.do(({ improve }) => improve(rig(0.2, 0.2)));
    expect(own.now).toEqual([60, 0.2]);
    for (let i = 0; i < 60; i += 1) own.do(({ undo }) => undo());
    expect(own.now).toEqual([10, 0.2]);
  });
});
