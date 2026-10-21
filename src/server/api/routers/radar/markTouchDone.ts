import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  actionSelect,
  createAction,
  toActionView,
} from "~/server/radar/actions";
import { LINKEDIN_TOUCH_LABELS } from "~/server/radar/config";
import { markTouchDoneInput } from "./markTouchDone.schema";

export const markTouchDone = radarProcedure
  .input(markTouchDoneInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    const company = await db.radarCompany.findFirst({
      where: { id: input.companyId, excludedAs: null },
      select: { id: true },
    });
    if (!company) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Company not found" });
    }
    const trimmed = input.personName?.trim() ?? "";
    const who = trimmed.length > 0 ? trimmed : "someone there";
    const summary = `${LINKEDIN_TOUCH_LABELS[input.touch]} · ${who}`;
    if (input.draftActionId) {
      const done = await db.radarAction.updateMany({
        where: {
          id: input.draftActionId,
          companyId: company.id,
          kind: "linkedin_touch",
          status: "draft",
        },
        data: { status: "done_manually", sentAt: new Date(), summary },
      });
      if (done.count > 0) {
        const updated = await db.radarAction.findUnique({
          where: { id: input.draftActionId },
          select: actionSelect,
        });
        const view = updated ? toActionView(updated) : null;
        if (view) return { action: view };
      }
    }
    const row = await createAction({
      kind: "linkedin_touch",
      riskClass: "r2",
      status: "done_manually",
      companyId: company.id,
      personId: input.personId,
      payload: {
        touch: input.touch,
        personName: input.personName,
        url: input.url,
        text: null,
      },
      summary,
      actor: { userId: me.id, email: me.email },
    });
    const action = toActionView(row);
    if (!action) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    return { action };
  });
