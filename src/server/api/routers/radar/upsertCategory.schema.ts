import { z } from "zod";
import {
  CATEGORY_COLORS,
  CATEGORY_DESCRIPTION_MAX,
  CATEGORY_LABEL_MAX,
} from "~/server/radar/categories";

export const categoryColorSchema = z.enum(CATEGORY_COLORS);

export const upsertCategoryInput = z.object({
  // Omitted = create.
  categoryId: z.string().min(1).optional(),
  label: z.string().trim().min(1, "Enter a name").max(CATEGORY_LABEL_MAX),
  description: z.string().trim().max(CATEGORY_DESCRIPTION_MAX).optional(),
  color: categoryColorSchema.nullable().default(null),
});

export type UpsertCategoryInput = z.infer<typeof upsertCategoryInput>;
