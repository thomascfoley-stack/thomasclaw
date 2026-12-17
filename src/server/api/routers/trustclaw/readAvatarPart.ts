import {
  APICallError,
  generateObject,
  NoObjectGeneratedError,
  type JSONValue,
} from "ai";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { acceptsImages, quickLook } from "./agent/model-traits";
import { resolveAgentModel } from "./agent/resolve-model";
import { decodeAvatarImage } from "./avatar-image";
import { modelsToAsk } from "./avatar-models";
import { promptFor } from "./readAvatarPart.prompts";
import { PART_ANSWERS, readAvatarPartInput } from "./readAvatarPart.schema";

type PartAnswer =
  | {
      state: "answered";
      // As the model gave it: an object, or text that didn't fit the schema.
      // recognise-answers.ts reads both.
      answer: JSONValue;
      // The name of the model that got the picture when it wasn't the main
      // one, so that the person can be told: it is billed to their key for that
      // one.
      otherModel: string | null;
    }
  // The request didn't go through, or took too long.
  | { state: "failed"; otherModel: string | null }
  // needsKey: no model has a key. cantSee: none that has one can look at
  // pictures.
  | { state: "needsKey" | "cantSee" };

// The person is waiting: all of finding a face takes 10 seconds at most.
const STEP_LIMIT = 9_000;

// One look at one picture of a face (recognise.ts) with the person's own model:
// the main one, or another of theirs when that one has no key or can't look at
// pictures. One that fails isn't replaced, because the picture would go to a
// second company unasked.
export const readAvatarPart = protectedProcedure
  .input(readAvatarPartInput)
  .mutation(async ({ ctx, input, signal }): Promise<PartAnswer> => {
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

    const { step } = input.part;
    const stop = AbortSignal.any([
      AbortSignal.timeout(STEP_LIMIT),
      ...(signal ? [signal] : []),
    ]);
    let state: "needsKey" | "cantSee" = "needsKey";
    const models = modelsToAsk(instance.id, instance.anthropicModel);
    for await (const { modelId, otherName } of models) {
      const model = await resolveAgentModel(instance.id, modelId).catch(
        () => null,
      );
      if (!model) continue;
      if (!(await acceptsImages(modelId))) {
        state = "cantSee";
        continue;
      }
      const answered = (answer: JSONValue): PartAnswer => ({
        state: "answered",
        answer,
        otherModel: otherName,
      });
      const failed = { state: "failed", otherModel: otherName } as const;
      try {
        const { object } = await generateObject({
          model,
          schema: PART_ANSWERS[step],
          maxRetries: 0,
          abortSignal: stop,
          ...quickLook(modelId),
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "image",
                  image: image.data,
                  mediaType: image.mimeType,
                  providerOptions: { openai: { imageDetail: "high" } },
                },
                { type: "text", text: promptFor(input.part) },
              ],
            },
          ],
        });
        return answered(object);
      } catch (error) {
        // Nearly the form asked for. An answer without any brackets is a
        // refusal, or from a model that didn't get to see the picture.
        const text = NoObjectGeneratedError.isInstance(error) && error.text;
        if (text && /[[{]/.test(text)) return answered(text);
        // Nobody is waiting any more.
        if (signal?.aborted) return failed;
        // The error itself holds the whole request, with the picture in it.
        console.error(
          `[avatar] ${step} with ${modelId} failed:`,
          error instanceof Error ? error.name : "unknown error",
          APICallError.isInstance(error) ? (error.statusCode ?? "") : "",
        );
        return failed;
      }
    }
    return { state };
  });
