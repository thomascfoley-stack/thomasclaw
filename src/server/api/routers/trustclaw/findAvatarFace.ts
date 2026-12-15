import { generateObject } from "ai";
import { TRPCError } from "@trpc/server";
import { DEFAULT_RIG, fitRig, type AvatarRig } from "~/lib/live-avatar/rig";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { acceptsImages, lightThinking } from "./agent/model-traits";
import { resolveAgentModel } from "./agent/resolve-model";
import { decodeAvatarImage } from "./avatar-image";
import { findAvatarFaceInput, foundFaceSchema } from "./findAvatarFace.schema";

const PROMPT = `This picture is about to become an animated avatar: its eyes will blink and look around, its mouth will smile, its head will turn, its hands will wave. Find the face of whoever or whatever it shows (a person, a pet, a statue, a cartoon, a toy, anything with a face) and mark its parts as ovals.

Every number is a fraction of the picture: across from 0 at the left edge to 1 at the right, down from 0 at the top to 1 at the bottom. Be exact; an eye marked a little off will blink in the wrong place.

If there are several faces, use the largest one.`;

interface FaceResult {
  found: boolean;
  needsKey: boolean;
  // The model can't look at pictures, so it wasn't asked.
  cantSee?: boolean;
  // The request didn't go through, so nothing looked at the picture.
  failed?: boolean;
  rig: AvatarRig;
}

// Looks at a picture with the user's model and says where the face is, as
// the rig the avatar engine animates. Without a key, or when the model can't
// look at pictures or finds no face, the starting rig comes back for the user
// to place.
export const findAvatarFace = protectedProcedure
  .input(findAvatarFaceInput)
  .mutation(async ({ ctx, input }): Promise<FaceResult> => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true, anthropicModel: true },
    });
    if (!instance) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
    }
    const image = decodeAvatarImage(input.image);
    if (!image) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "That picture can't be used. Try a PNG, JPEG or WebP.",
      });
    }

    const modelId = instance.anthropicModel;
    const model = await resolveAgentModel(instance.id, modelId).catch(
      () => null,
    );
    if (!model) return { found: false, needsKey: true, rig: DEFAULT_RIG };
    if (!(await acceptsImages(modelId))) {
      return { found: false, needsKey: false, cantSee: true, rig: DEFAULT_RIG };
    }

    try {
      const { object } = await generateObject({
        model,
        schema: foundFaceSchema,
        ...lightThinking(modelId),
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: PROMPT },
              { type: "image", image: image.data, mediaType: image.mimeType },
            ],
          },
        ],
      });
      if (!object.hasFace || object.eyes.length === 0) {
        return { found: false, needsKey: false, rig: DEFAULT_RIG };
      }
      return {
        found: true,
        needsKey: false,
        rig: fitRig({
          head: object.head,
          eyes: object.eyes,
          mouth: object.mouth,
          nose: object.nose,
          sways: [
            ...object.sways.slice(0, 4),
            ...object.hands
              .slice(0, 2)
              .map((hand) => ({ ...hand, hand: true })),
          ],
          energy: 1,
        }),
      };
    } catch (error) {
      console.error("[avatar] finding the face failed:", error);
      return { found: false, needsKey: false, failed: true, rig: DEFAULT_RIG };
    }
  });
