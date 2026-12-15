import { type AvatarRig } from "~/lib/live-avatar/rig";
import {
  headFrame,
  isFramed,
  middleFrame,
  reframe,
  wholeFrame,
  type Frame,
} from "./avatar-frame";
import { cutPhoto, type Photo } from "./avatar-upload";

export interface FoundFace {
  found: boolean;
  needsKey: boolean;
  rig: AvatarRig;
}

// Looking again pays off once the face is this much larger than it was.
const CLOSER = 0.8;

// Finds the face in a photo and cuts the picture to keep around it, wherever
// in the photo it is and however small. `look` marks the face in a picture.
export async function findFace(
  photo: Photo,
  look: (image: string) => Promise<FoundFace>,
): Promise<FoundFace & { image: string; frame: Frame }> {
  const middle = middleFrame(photo);
  const image = cutPhoto(photo, middle);
  let seen = middle;
  let face = await look(image);
  const whole = wholeFrame(photo);
  if (!face.found && !face.needsKey && middle.side < whole.side * 0.95) {
    const far = await look(cutPhoto(photo, whole));
    if (far.found) {
      seen = whole;
      face = far;
    }
  }
  if (!face.found) return { ...face, image, frame: middle };

  if (isFramed(photo, seen, face.rig)) return { ...face, image, frame: seen };
  const frame = headFrame(photo, seen, face.rig);
  const near = cutPhoto(photo, frame);
  const again =
    frame.side < seen.side * CLOSER ? await look(near).catch(() => null) : null;
  return {
    ...face,
    rig: again?.found ? again.rig : reframe(face.rig, seen, frame),
    image: near,
    frame,
  };
}
