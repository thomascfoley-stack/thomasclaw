import { z } from "zod";

export const findAvatarFaceInput = z.object({
  // The picture as a data URL (PNG, JPEG or WebP).
  image: z.string().max(1_000_000),
});

const oval = z.object({
  cx: z.number().describe("Centre, across: 0 is the left edge, 1 the right"),
  cy: z.number().describe("Centre, down: 0 is the top edge, 1 the bottom"),
  rx: z.number().describe("Half its width, as a fraction of the picture"),
  ry: z.number().describe("Half its height, as a fraction of the picture"),
});

// What the model is asked to mark on the picture. Loose on purpose: the
// numbers are pulled into range afterwards (fitRig) and anything past the
// count asked for is dropped, so a face found a little outside the limits is
// still used.
export const foundFaceSchema = z.object({
  hasFace: z
    .boolean()
    .describe("False only if nothing in the picture has a face at all"),
  head: oval.describe("The whole head, hair and ears included"),
  eyes: z
    .array(oval)
    .describe(
      "Up to two: each visible eye, the left one in the picture first: the opening between the lids and no more",
    ),
  mouth: oval
    .nullable()
    .describe("The lips, or the line of a closed mouth. Null if hidden"),
  nose: oval
    .nullable()
    .describe("The tip of the nose and the nostrils. Null if hidden"),
  sways: z
    .array(
      oval.extend({
        label: z.string().describe("Two words at most, such as Left ear"),
        ax: z.number().describe("Where it is attached, across"),
        ay: z.number().describe("Where it is attached, down"),
      }),
    )
    .describe(
      "Up to four parts that would swing when the head moves: a lock of hair, a braid, an ear, an antenna, a tassel, whiskers. No hands here",
    ),
  hands: z
    .array(
      oval.extend({
        label: z.string().describe("Left hand or Right hand, as seen here"),
        ax: z.number().describe("Its shoulder, elbow or sleeve, across"),
        ay: z.number().describe("Its shoulder, elbow or sleeve, down"),
      }),
    )
    .describe(
      "Up to two: each hand, paw or wing in view, with as much of its bare arm as shows, up to the sleeve or the shoulder. Empty if there are none",
    ),
});
