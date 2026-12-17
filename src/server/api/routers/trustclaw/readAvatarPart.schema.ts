import { z } from "zod";

// The marks a model is asked to check, as they are drawn on the picture.
export const MARKS = {
  "1": { colour: "#22E6FF", name: "left eye, as seen here" },
  "2": { colour: "#7CFF4F", name: "right eye, as seen here" },
  M: { colour: "#FFE600", name: "mouth" },
  N: { colour: "#FF5CF4", name: "nose" },
} as const;
const markTag = z.enum(["1", "2", "M", "N"]);
export type MarkTag = z.infer<typeof markTag>;

// What an earlier step said it is looking at. The only free text that ends up
// in a prompt: one short line, without brackets or quotes to break out of.
const what = z
  .string()
  .max(120)
  .transform((text) => text.replace(/[^\p{L}\p{N},.'-]+/gu, " ").trim());
const eyes = z.union([z.literal(1), z.literal(2)]);

// One look at one picture of a face. The text that goes with it is written on
// the server (readAvatarPart.prompts.ts).
const stepInput = z.discriminatedUnion("step", [
  // All of the photo, or the part with a small head: what is where.
  z.object({ step: z.literal("look") }),
  // Enlarged: the edge of each eye.
  z.object({ step: z.literal("eyes"), what, eyes }),
  // Enlarged: the edges of nose and mouth.
  z.object({
    step: z.literal("mouth"),
    what,
    parts: z
      .array(z.enum(["nose", "mouth"]))
      .min(1)
      .max(2),
  }),
  // Enlarged: the marks drawn on the face, to be corrected.
  z.object({
    step: z.literal("check"),
    what,
    marks: z.array(markTag).min(1).max(4),
  }),
  // Each eye on its own, as large as it gets, one above the other.
  z.object({ step: z.literal("fine"), what, eyes }),
]);

export const readAvatarPartInput = z.object({
  // The picture as a data URL (PNG, JPEG or WebP), 1000 pixels square.
  image: z.string().max(1_000_000),
  part: stepInput,
});
export type ReadAvatarPartInput = z.infer<typeof readAvatarPartInput>;
export type AvatarPart = ReadAvatarPartInput["part"];

// What a model is asked to answer. Plain on purpose, with every field required
// and no limits on numbers or lengths: that is what every provider's
// structured output takes. recognise-answers.ts reads these, and nearly
// anything a model writes instead.

const box = z.object({
  left: z.number(),
  top: z.number(),
  right: z.number(),
  bottom: z.number(),
});
const jointed = box.extend({
  name: z.string().describe("Two words at most, such as Left ear"),
  jointX: z.number(),
  jointY: z.number(),
});
const points = z.string().describe('"x,y x,y x,y", once around');
const eyesAnswer = z.object({
  eyes: z.array(z.object({ seen: z.boolean(), points })),
});

export const PART_ANSWERS = {
  look: z.object({
    hasFace: z.boolean(),
    what: z.string(),
    head: box.nullable(),
    eyes: z.array(box),
    mouth: box.nullable(),
    nose: box.nullable(),
    parts: z.array(jointed),
    hands: z.array(jointed),
  }),
  eyes: eyesAnswer,
  mouth: z.object({ mouth: points.nullable(), nose: points.nullable() }),
  check: z.object({
    marks: z.array(
      z.object({
        tag: z.string(),
        right: z.boolean(),
        gone: z.boolean(),
        points: points.nullable(),
      }),
    ),
    missing: z.array(
      z.object({ part: z.enum(["eye", "mouth", "nose"]), points }),
    ),
  }),
  fine: eyesAnswer,
} satisfies Record<AvatarPart["step"], z.ZodTypeAny>;
