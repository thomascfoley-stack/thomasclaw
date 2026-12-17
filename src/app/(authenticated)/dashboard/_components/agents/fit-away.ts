import type { Picture } from "~/lib/live-avatar/snap";
import type { AvatarRig } from "~/lib/live-avatar/rig";
import { fitAll } from "./avatar-fit";
import type { Answer, Question } from "./fit-worker";
import { inWorker, NoWorker } from "./in-worker";

const ask = inWorker<Question, Answer>(
  () =>
    new Worker(new URL("./fit-worker.ts", import.meta.url), {
      type: "module",
    }),
);

// What fitAll does, but off the page where that can be done: it takes seconds
// on a slow phone, and nobody could go on moving a mark meanwhile.
export async function fitAway(
  rig: AvatarRig,
  picture: Picture,
  stopped: () => boolean,
  exact: AvatarRig,
): Promise<Answer> {
  try {
    return await ask({ rig, picture, exact });
  } catch (error) {
    if (!(error instanceof NoWorker)) throw error;
    return fitAll(rig, picture, stopped, exact);
  }
}
