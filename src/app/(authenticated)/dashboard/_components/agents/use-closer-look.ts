import { useEffect, useRef, useState } from "react";
import { trpc } from "~/clients/trpc";
import type { AvatarRig } from "~/lib/live-avatar/rig";
import {
  lookCloser,
  type Looked,
  type MarkedFace,
  type Marks,
} from "./avatar-find-face";
import type { Frame } from "./avatar-frame";
import type { Photo } from "./avatar-upload";

// The AI model is mentioned once it takes this long: without a key the answer
// is there sooner.
const PAUSE = 700;

// Keeps the looks for a face apart, and has the user's AI model take its look
// while they go on working.
export function useCloserLook({
  isUntouched,
  onBetter,
  onMove,
}: {
  // Whether the shapes are still as they were found.
  isUntouched: () => boolean;
  // Better marks for the picture that is shown.
  onBetter: (rig: AvatarRig) => void;
  // The face turned out to be on another square of the photo.
  onMove: (photo: Photo, marks: Marks) => void;
}) {
  const { client } = trpc.useUtils();
  const [looking, setLooking] = useState(false);
  const task = useRef<AbortController | null>(null);
  // Better marks wait while one is held, so that it doesn't slip away.
  const held = useRef(false);
  const waiting = useRef<(() => void) | null>(null);
  useEffect(() => () => task.current?.abort(), []);

  // Ends the last look. The signal tells when the one that begins now is over
  // too.
  function begin() {
    task.current?.abort();
    task.current = new AbortController();
    waiting.current = null;
    setLooking(false);
    return task.current.signal;
  }

  function hold({
    isPrimary,
    pointerId,
  }: Pick<PointerEvent, "isPrimary" | "pointerId">) {
    // A second finger holds nothing, and lets go of nothing.
    if (!isPrimary) return;
    held.current = true;
    const letGo = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      window.removeEventListener("pointerup", letGo);
      window.removeEventListener("pointercancel", letGo);
      held.current = false;
      waiting.current?.();
      waiting.current = null;
    };
    window.addEventListener("pointerup", letGo);
    window.addEventListener("pointercancel", letGo);
  }

  // Null when the look was ended. See lookCloser.
  async function look(
    photo: Photo,
    face: MarkedFace,
    signal: AbortSignal,
    kept?: Frame,
  ): Promise<Looked | null> {
    let { frame } = face;
    const show = (marks: Marks) => {
      if (marks.frame === frame) return onBetter(marks.rig);
      frame = marks.frame;
      onMove(photo, marks);
    };
    const pause = setTimeout(setLooking, PAUSE, true);
    try {
      return await lookCloser(
        photo,
        (question, signal) =>
          client.trustclaw.readAvatarPart.mutate(question, { signal }),
        {
          face,
          kept,
          mayMove: () => !held.current && isUntouched(),
          onMarks: (marks) => {
            if (held.current) waiting.current = () => show(marks);
            else show(marks);
          },
          signal,
        },
      );
    } catch {
      if (signal.aborted) return null;
      return { state: "failed", doubts: [], otherModel: null };
    } finally {
      clearTimeout(pause);
      if (!signal.aborted) setLooking(false);
    }
  }

  return { looking, begin, hold, look };
}
