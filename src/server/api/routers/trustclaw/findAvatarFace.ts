import { generateObject } from "ai";
import { TRPCError } from "@trpc/server";
import { DEFAULT_RIG, fitRig } from "~/lib/live-avatar/rig";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { isHouseModel, resolveAgentModel } from "./agent/resolve-model";
import { decodeAvatarImage } from "./avatar-image";
import { findAvatarFaceInput, foundFaceSchema } from "./findAvatarFace.schema";

const PROMPT = `This picture is about to become an animated avatar: its eyes will blink and look around, its mouth will smile, its head will turn. Find the face of whoever or whatever it shows (a person, a pet, a statue, a cartoon, a toy, anything with a face) and mark its parts as ovals.

Every number is a fraction of the picture: across from 0 at the left edge to 1 at the right, down from 0 at the top to 1 at the bottom. Be exact; an eye marked a little off will blink in the wrong place.

If there are several faces, use the largest one.`;

// Of the free models only Kimi's flagship reliably reads pictures and fills in
// a schema, so it does the looking for anyone on a free model. It thinks as
// hard as it can unless told otherwise, which can outlast the request.
const HOUSE_VISION_MODEL = "house/kimi-k3";

// Looks at a picture with the user's model and says where the face is, as
// the rig the avatar engine animates. When the model can't look at pictures
// or finds no face, the starting rig comes back for the user to place.
export const findAvatarFace = protectedProcedure
  .input(findAvatarFaceInput)
  .mutation(async ({ ctx, input }) => {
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

    try {
      const house = isHouseModel(instance.anthropicModel);
      const model = await resolveAgentModel(
        instance.id,
        house ? HOUSE_VISION_MODEL : instance.anthropicModel,
      );
      const { object } = await generateObject({
        model,
        schema: foundFaceSchema,
        ...(house && {
          providerOptions: { openai: { reasoningEffort: "low" } },
        }),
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
        return { found: false, rig: DEFAULT_RIG };
      }
      return {
        found: true,
        rig: fitRig({
          head: object.head,
          eyes: object.eyes,
          mouth: object.mouth,
          nose: object.nose,
          sways: object.sways,
          energy: 1,
        }),
      };
    } catch (error) {
      console.error("[avatar] finding the face failed:", error);
      return { found: false, rig: DEFAULT_RIG };
    }
  });
