import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { upsertCategory as upsertCategoryRow } from "~/server/radar/categories";
import { scheduleRadarHydraSync } from "~/server/radar/hydra-sync";
import { recordActivityForUser } from "../trustclaw/activity-memory";
import { upsertCategoryInput } from "./upsertCategory.schema";

// Create or edit a competitor category (docs/radar-competitors-plan.md C4).
export const upsertCategory = radarProcedure
  .input(upsertCategoryInput)
  .mutation(async ({ ctx, input }) => {
    const result = await upsertCategoryRow({
      id: input.categoryId ?? null,
      label: input.label,
      description: input.description ?? null,
      color: input.color,
      actorEmail: ctx.session.user.email,
    });
    if (!result.ok) {
      throw new TRPCError({ code: result.code, message: result.message });
    }
    recordActivityForUser(ctx.session.user.id, {
      kind: "radar",
      title: `${result.created ? "Created" : "Edited"} Radar category ${result.label}`,
      key: `radar_category_${result.id}`,
    });
    if (!result.created) scheduleRadarHydraSync();
    return { id: result.id, slug: result.slug, label: result.label };
  });
