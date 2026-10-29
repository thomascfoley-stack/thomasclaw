import { z } from "zod";
import {
  SHARE_TEXT_MAX,
  SHARE_TITLE_MAX,
} from "~/server/office/spaces/limits";

export const shareToSpaceInput = z.object({
  spaceId: z.string().min(1),
  title: z
    .string()
    .trim()
    .min(1, "Give it a title")
    .max(SHARE_TITLE_MAX, `Keep the title under ${SHARE_TITLE_MAX} characters`),
  text: z
    .string()
    .trim()
    .min(1, "Write what you want to share")
    .max(SHARE_TEXT_MAX, "That's too long for one share"),
});
export type ShareToSpaceInput = z.infer<typeof shareToSpaceInput>;

export const shareTaskResultInput = z.object({
  spaceId: z.string().min(1),
  jobId: z.string().min(1),
});
export type ShareTaskResultInput = z.infer<typeof shareTaskResultInput>;

export const deleteSpaceItemInput = z.object({
  spaceId: z.string().min(1),
  itemId: z.string().min(1),
});
