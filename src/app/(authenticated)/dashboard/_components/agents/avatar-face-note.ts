import type { AvatarRig } from "~/lib/live-avatar/rig";
import type { Looked, MarkedFace } from "./avatar-find-face";

const FOUND =
  "Found the face. If a shape looks off, pick it and pull its edge into place.";
const UNSURE =
  "This may be the face, but I'm not sure. Check each shape and pull any that is off into place.";
export const NOT_FOUND =
  "I couldn't find the face. Put the Head mark around the head, then press Crop to head.";

const HINTS: Partial<Record<Looked["state"], string>> = {
  needsKey: " Add an AI key in Settings and I'll look more closely.",
  cantSee:
    " Your AI model can't look at pictures. Pick one that can in Settings and I'll look more closely.",
  failed:
    " Your AI model couldn't look just now. Press Auto-fit to have it try again.",
};

// The person pays for that model too, so this is said whatever it saw.
export const shownTo = (otherModel: string) =>
  `I showed the picture to ${otherModel}, because your main model can't look at it.`;

function doubted({ doubts }: Looked, { eyes }: AvatarRig) {
  const marked = doubts.filter((part) => part !== "eye1" || eyes.length > 1);
  const both = marked.includes("eye0") && marked.includes("eye1");
  const names = new Set(
    marked.map((part) =>
      part === "mouth" || part === "nose"
        ? `the ${part}`
        : both
          ? "both eyes"
          : eyes.length < 2
            ? "the eye"
            : part === "eye0"
              ? "the left eye"
              : "the right eye",
    ),
  );
  return new Intl.ListFormat("en").format(names);
}

// What to tell the user once everyone has looked: how far the marks can be
// trusted, who else got the picture, and what to do about the rest. `otherwise`
// is what to say when nobody found a face.
export function faceNote(
  state: MarkedFace["state"],
  looked: Looked | null,
  rig: AvatarRig,
  otherwise = NOT_FOUND,
): string {
  const marks = aboutMarks(state, looked, rig, otherwise);
  if (!looked) return marks;
  const hint = HINTS[looked.state] ?? "";
  if (!looked.otherModel) return marks + hint;
  const shown = `${marks} ${shownTo(looked.otherModel)}`;
  return looked.state === "failed"
    ? `${shown} It gave no useful answer. Press Auto-fit to have it try again.`
    : shown + hint;
}

function aboutMarks(
  state: MarkedFace["state"],
  looked: Looked | null,
  rig: AvatarRig,
  otherwise: string,
) {
  if (looked?.state === "outside") {
    return "The face is outside this part of the photo. To use it, press Cancel and choose the picture again.";
  }
  if (looked?.state === "found") {
    const parts = doubted(looked, rig);
    return parts ? `Found the face, but check ${parts}.` : FOUND;
  }
  if (state === "sure") return FOUND;
  return state === "unsure" ? UNSURE : otherwise;
}
