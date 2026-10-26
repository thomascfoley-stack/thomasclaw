import { z } from "zod";

export const deleteCategoryInput = z.object({
  categoryId: z.string().min(1),
});

export type DeleteCategoryInput = z.infer<typeof deleteCategoryInput>;
