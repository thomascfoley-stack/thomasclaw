import type { AvatarRig } from "~/lib/live-avatar/rig";
import type { Picture } from "~/lib/live-avatar/snap";
import { fitAll } from "./avatar-fit";

export interface Question {
  rig: AvatarRig;
  picture: Picture;
  exact: AvatarRig;
}
export type Answer = Awaited<ReturnType<typeof fitAll>>;

// Fits shapes to a picture off the page (see fit-away.ts).
self.onmessage = ({ data }: MessageEvent<Question & { id: number }>) => {
  const { id, rig, picture, exact } = data;
  void fitAll(rig, picture, undefined, exact).then(
    (answer) => self.postMessage({ ...answer, id }),
    (error: unknown) =>
      self.postMessage({
        id,
        error: error instanceof Error ? error.message : "It didn't work",
      }),
  );
};
