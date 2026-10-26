import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { deleteCategory as deleteCategoryRow } from "~/server/radar/categories";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { recordActivityForUser } from "../trustclaw/activity-memory";
import { deleteCategoryInput } from "./deleteCategory.schema";

// Deletes a category; competitors that carried it are only detached.
export const deleteCategory = radarProcedure
  .input(deleteCategoryInput)
  .mutation(async ({ ctx, input }) => {
    const result = await deleteCategoryRow(input.categoryId);
    if (!result.ok) {
      throw new TRPCError({ code: result.code, message: result.message });
    }
    recordActivityForUser(ctx.session.user.id, {
      kind: "radar",
      title: `Deleted Radar category ${result.label}`,
      key: `radar_category_${input.categoryId}`,
    });
    scheduleRadarHydraSync();
    return { id: input.categoryId };
  });
