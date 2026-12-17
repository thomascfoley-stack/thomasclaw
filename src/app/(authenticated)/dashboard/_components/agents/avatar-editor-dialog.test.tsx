// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RIG, type AvatarRig } from "~/lib/live-avatar/rig";
import type {
  findFace,
  lookCloser,
  Looked,
  MarkedFace,
} from "./avatar-find-face";
import type { Frame } from "./avatar-frame";
import type { cutPhoto, loadPicture, readPhoto } from "./avatar-upload";

const mocks = vi.hoisted(() => ({
  findFace: vi.fn(),
  lookCloser: vi.fn(),
  readPhoto: vi.fn<typeof readPhoto>(),
  cutPhoto: vi.fn<typeof cutPhoto>(),
  loadPicture: vi.fn<typeof loadPicture>(),
  save: vi.fn(),
}));
vi.mock("./avatar-find-face", () => ({
  findFace: mocks.findFace,
  lookCloser: mocks.lookCloser,
  loadFinders: vi.fn(),
}));
vi.mock("./avatar-upload", () => ({
  readPhoto: mocks.readPhoto,
  cutPhoto: mocks.cutPhoto,
  loadPicture: mocks.loadPicture,
  avatarSrc: (id: string) => `/api/avatar/${id}`,
}));
vi.mock("./live-avatar", () => ({ LiveAvatar: () => null }));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({ client: {} }),
    trustclaw: {
      saveAvatar: {
        useMutation: () => ({ mutateAsync: mocks.save, isPending: false }),
      },
    },
  },
}));

import { AvatarEditorDialog } from "./avatar-editor-dialog";

type Options = Parameters<typeof lookCloser>[2];

const FRAME = { x: 350, y: 0, side: 900 };
const oval = (cx: number) => ({ cx, cy: 0.5, rx: 0.1, ry: 0.1 });
// Where the mouth and the nose are says whose marks they are.
const rigAt = (at: number): AvatarRig => ({
  ...DEFAULT_RIG,
  mouth: oval(at),
  nose: oval(at),
  sways: [],
});
const face = (state: MarkedFace["state"], at = 0.1) => ({
  state,
  rig: rigAt(at),
  frame: FRAME,
});

// The AI model's look, for the test to carry on with.
let model: Options & {
  end: (state: Looked["state"], otherModel?: string) => Promise<void>;
};

beforeEach(() => {
  Element.prototype.animate = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  mocks.save.mockReset().mockResolvedValue({ id: "new" });
  mocks.readPhoto
    .mockReset()
    .mockResolvedValue({ width: 1600, height: 900 } as HTMLCanvasElement);
  // A picture is named after the square it was cut from.
  mocks.cutPhoto
    .mockReset()
    .mockImplementation((_, { x }) => `data:image/webp;base64,${x}`);
  mocks.loadPicture.mockReset().mockResolvedValue(null);
  mocks.lookCloser
    .mockReset()
    .mockImplementation((...[, , options]: Parameters<typeof lookCloser>) => {
      return new Promise<Looked>((done) => {
        model = {
          ...options,
          end: (state, otherModel) =>
            act(async () =>
              done({ state, doubts: [], otherModel: otherModel ?? null }),
            ),
        };
      });
    });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const find = (found: Awaited<ReturnType<typeof findFace>>) =>
  mocks.findFace.mockResolvedValue(found);
const better = (at: number, frame = FRAME) =>
  act(() => model.onMarks({ rig: rigAt(at), frame }));

async function upload() {
  const user = userEvent.setup();
  const view = render(
    <AvatarEditorDialog open onOpenChange={vi.fn()} onSaved={vi.fn()} />,
  );
  const input = document.querySelector<HTMLInputElement>("input[type=file]");
  await user.upload(input!, new File(["x"], "Bear.png", { type: "image/png" }));
  await waitFor(() => expect(mark("mouth")).not.toBeNull());
  return { ...view, user };
}
const mark = (part: string) => document.querySelector(`[data-part="${part}"]`);
// What would be saved now.
async function saved() {
  fireEvent.click(screen.getByRole("button", { name: "Save avatar" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  const [{ rig, image }] = mocks.save.mock.lastCall as [
    { rig: AvatarRig; image: string },
  ];
  const { body, energy } = rig;
  return { mouth: rig.mouth!.cx, nose: rig.nose!.cx, body, energy, image };
}
// Moves the part that is picked by one step.
const nudge = () => {
  const part = mark("mouth")!;
  fireEvent.keyDown(part.closest("svg")!, { key: "ArrowRight" });
};
const pickMouth = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Mouth" }));

describe("AvatarEditorDialog", () => {
  it("doesn't ask the AI model about a face the browser is sure of", async () => {
    find(face("sure"));
    await upload();
    expect(await screen.findByText(/^Found the face\./)).toBeVisible();
    expect(mocks.lookCloser).not.toHaveBeenCalled();
    expect(await saved()).toMatchObject({ mouth: 0.1, nose: 0.1 });
  });

  it("shows the browser's marks at once, and better ones as they come", async () => {
    find(face("unsure"));
    await upload();
    expect(screen.queryByText(/Looking closer/)).toBeNull();
    expect(
      await screen.findByText("Looking closer with your AI model…"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Save avatar" })).toBeEnabled();

    better(0.3);
    expect(mark("mouth")!.innerHTML).toContain("M40");
    await model.end("found");
    expect(screen.getByRole("status")).toHaveTextContent(/^Found the face\./);
    expect(await saved()).toMatchObject({ mouth: 0.3, nose: 0.3 });
  });

  it("stops saying that it looks once the look is over", async () => {
    find(face("unsure"));
    const { user } = await upload();
    await screen.findByText(/Looking closer/);
    await model.end("found");
    await pickMouth(user);
    nudge();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("leaves what the user has moved, also when it is undone", async () => {
    find(face("unsure"));
    const { user } = await upload();
    await pickMouth(user);
    nudge();
    expect(model.mayMove()).toBe(false);
    better(0.3);
    const own = await saved();
    expect(own.mouth).toBeCloseTo(0.1 + 1 / 512);
    expect(own.nose).toBe(0.3);

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await saved()).toMatchObject({ mouth: 0.3, nose: 0.3 });
  });

  it("waits with better marks while one is held", async () => {
    find(face("unsure"));
    await upload();
    const picture = mark("mouth")!.closest("svg")!;
    fireEvent.pointerDown(picture, { isPrimary: true });
    expect(model.mayMove()).toBe(false);
    better(0.3);
    expect(mark("mouth")!.innerHTML).not.toContain("M40");
    fireEvent.pointerUp(picture);
    expect(mark("mouth")!.innerHTML).toContain("M40");
    expect(model.mayMove()).toBe(true);
  });

  it("lets go of a mark when the browser takes the touch over", async () => {
    find(face("unsure"));
    await upload();
    const picture = mark("mouth")!.closest("svg")!;
    fireEvent.pointerDown(picture, { pointerId: 1, isPrimary: true });
    better(0.3);
    fireEvent.pointerCancel(picture, { pointerId: 1, isPrimary: true });
    expect(mark("mouth")!.innerHTML).toContain("M40");
    expect(model.mayMove()).toBe(true);
  });

  it("goes on waiting when a second finger comes and goes", async () => {
    Element.prototype.setPointerCapture = vi.fn();
    const box = { left: 0, top: 0, width: 400, height: 400 } as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(box);
    find(face("unsure"));
    await upload();
    const part = mark("mouth")!;
    const first = (clientX: number) => ({
      pointerId: 1,
      isPrimary: true,
      clientX,
      clientY: 200,
    });
    const second = { pointerId: 2, isPrimary: false };
    fireEvent.pointerDown(part.querySelector("[class*=cursor]")!, first(40));
    const picture = part.closest("svg")!;
    fireEvent.pointerMove(picture, first(60));
    fireEvent.pointerDown(picture, second);
    fireEvent.pointerUp(picture, second);
    better(0.3);
    expect(mark("nose")!.innerHTML).not.toContain("M40");
    fireEvent.pointerMove(picture, first(80));
    fireEvent.pointerUp(picture, first(80));
    better(0.35);
    const { mouth, nose } = await saved();
    expect(mouth).toBeCloseTo(0.2);
    expect(nose).toBe(0.35);
  });

  it("goes to another square of the photo when the face is there", async () => {
    find(face("none"));
    await upload();
    better(0.3, { x: 20, y: 0, side: 400 });
    expect(await saved()).toMatchObject({
      mouth: 0.3,
      image: "data:image/webp;base64,20",
    });
  });

  it("keeps the body and the liveliness when the square changes", async () => {
    find(face("none"));
    const { user } = await upload();
    await user.click(screen.getByRole("button", { name: "Add legs" }));
    fireEvent.change(screen.getByLabelText("Liveliness"), {
      target: { value: "1.6" },
    });
    better(0.3, { x: 20, y: 0, side: 400 });
    const { body, energy } = await saved();
    expect(body).toBe("legs");
    expect(energy).toBe(1.6);
  });

  it("ends the look when the avatar is saved or the dialog closes", async () => {
    find(face("unsure"));
    await upload();
    expect(model.signal.aborted).toBe(false);
    await saved();
    expect(model.signal.aborted).toBe(true);
    cleanup();

    const { unmount } = await upload();
    const { signal } = model;
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it("says what to do when nobody finds a face", async () => {
    find(face("none"));
    await upload();
    await model.end("needsKey");
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/^I couldn't find the face\./);
    expect(status).toHaveTextContent(/Add an AI key/);
    expect(screen.getByRole("button", { name: "Head" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("names the other model that got the picture, whatever the user did meanwhile", async () => {
    find(face("none"));
    const { user } = await upload();
    await pickMouth(user);
    nudge();
    await model.end("noFace", "My Gemini");
    expect(screen.getByRole("status")).toHaveTextContent(
      /^I showed the picture to My Gemini/,
    );
  });

  it("says so when the AI model's look breaks", async () => {
    find(face("unsure"));
    mocks.lookCloser.mockRejectedValue(new Error("No canvas"));
    await upload();
    expect(
      await screen.findByText(/couldn't look just now\. Press Auto-fit/),
    ).toBeVisible();
    expect(screen.queryByText(/Looking closer/)).toBeNull();
  });

  it("says so when the picture can't be cut, and can be used then", async () => {
    find(face("unsure"));
    mocks.cutPhoto.mockReturnValueOnce("data:image/webp;base64,0");
    mocks.cutPhoto.mockImplementationOnce(() => {
      throw new Error("No canvas");
    });
    await upload();
    expect(
      await screen.findByText(/^I couldn't find the face\./),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Save avatar" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Head" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("says nothing about a file that failed once another is there", async () => {
    find(face("sure"));
    let fail: (reason: Error) => void = vi.fn();
    mocks.readPhoto.mockReturnValueOnce(
      new Promise((_, reject) => (fail = reject)),
    );
    const { container } = render(
      <AvatarEditorDialog open onOpenChange={vi.fn()} onSaved={vi.fn()} />,
    );
    const input = container.ownerDocument.querySelector("input[type=file]")!;
    const files = [new File(["x"], "Bear.png", { type: "image/png" })];
    fireEvent.change(input, { target: { files } });
    fireEvent.change(input, { target: { files } });
    const status = await screen.findByText(/^Found the face\./);
    await act(async () => fail(new Error("Not a picture")));
    expect(status).toHaveTextContent(/^Found the face\./);
  });

  describe("looking again", () => {
    const crop = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole("button", { name: "Head" }));
      await user.click(screen.getByRole("button", { name: "Crop to head" }));
    };
    const autoFit = (user: ReturnType<typeof userEvent.setup>) =>
      user.click(screen.getByRole("button", { name: "Auto-fit" }));
    // Once the marks are there: a look by the AI model has begun.
    const again = () =>
      waitFor(() => expect(mocks.lookCloser).toHaveBeenCalledTimes(2));
    // A head that is small enough to crop to.
    const far = (state: MarkedFace["state"]) => {
      const head = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2 };
      return { ...face(state), rig: { ...rigAt(0.1), head } };
    };
    const flat = {
      side: 64,
      pixels: new Uint8ClampedArray(4 * 64 * 64).fill(200),
    };

    it("stays on the square that is shown", async () => {
      mocks.loadPicture.mockResolvedValue(flat);
      find(far("unsure"));
      const { user } = await upload();
      await model.end("failed");
      await autoFit(user);
      await again();
      expect(mocks.findFace).toHaveBeenLastCalledWith(expect.anything(), FRAME);
      expect(model.kept).toEqual(FRAME);
      await model.end("failed");

      await crop(user);
      await waitFor(() => expect(mocks.lookCloser).toHaveBeenCalledTimes(3));
      const [, near] = mocks.findFace.mock.lastCall as [unknown, Frame];
      expect(near.side).toBeLessThan(FRAME.side);
      expect(model.kept).toEqual(near);
      expect((await saved()).image).toBe(`data:image/webp;base64,${near.x}`);
    });

    it("keeps what is the user's own when better marks come", async () => {
      mocks.loadPicture.mockResolvedValue(flat);
      find(face("unsure"));
      const { user } = await upload();
      await model.end("failed");
      await pickMouth(user);
      nudge();
      find(face("unsure", 0.2));
      await autoFit(user);
      await again();
      better(0.3);
      const fitted = await saved();
      expect(fitted.mouth).toBeCloseTo(0.1 + 1 / 512);
      expect(fitted.nose).toBe(0.3);

      mocks.lookCloser.mockClear();
      await crop(user);
      await waitFor(() => expect(mocks.lookCloser).toHaveBeenCalled());
      const { mouth } = await saved();
      better(0.4);
      expect(await saved()).toMatchObject({ mouth, nose: 0.4 });
    });

    it("ends with the step back that undoes it", async () => {
      mocks.loadPicture.mockResolvedValue(flat);
      find(face("unsure"));
      const { user } = await upload();
      await model.end("failed");
      find(face("unsure", 0.2));
      await autoFit(user);
      await again();
      expect(model.signal.aborted).toBe(false);
      await user.click(screen.getByRole("button", { name: "Undo" }));
      expect(model.signal.aborted).toBe(true);
      expect(await saved()).toMatchObject({ mouth: 0.1, nose: 0.1 });
    });

    it.each(["browser", "AI model"])(
      "doesn't let a guess replace a face that the %s has seen",
      async (who) => {
        find(face(who === "browser" ? "sure" : "unsure"));
        const { user } = await upload();
        if (who === "AI model") await model.end("found");
        mocks.lookCloser.mockClear();
        find(face("unsure", 0.8));
        await crop(user);
        await screen.findByText(/^Now pick any part/);
        expect(mocks.lookCloser).not.toHaveBeenCalled();
        expect((await saved()).mouth).toBeLessThan(0.5);
      },
    );

    it("goes back to the picture from before when a crop breaks", async () => {
      find(far("sure"));
      const { user } = await upload();
      mocks.findFace.mockRejectedValue(new Error("No canvas"));
      await crop(user);
      expect(await screen.findByText(/^That didn't work\./)).toBeVisible();
      expect(await saved()).toMatchObject({
        mouth: 0.1,
        nose: 0.1,
        image: "data:image/webp;base64,350",
      });
    });
  });
});
