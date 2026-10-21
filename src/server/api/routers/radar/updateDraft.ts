import { TRPCError } from "@trpc/server";
import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  actionSelect,
  parseEmail,
  parseLinkedinTouch,
  previewHashOf,
} from "~/server/radar/actions";
import { updateDraftInput } from "./updateDraft.schema";

export const updateDraft = radarProcedure
  .input(updateDraftInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    const row = await db.radarAction.findFirst({
      where: { id: input.actionId, actorUserId: me.id, status: "draft" },
      select: actionSelect,
    });
    if (!row) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Draft not found" });
    }

    if (row.kind === "email_draft") {
      const current = parseEmail(row.payload);
      if (!current) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Draft is unreadable",
        });
      }
      const next = {
        ...current,
        to: input.to === undefined ? current.to : input.to,
        subject: input.subject?.trim() ?? current.subject,
        body: input.body?.trim() ?? current.body,
      };
      const previewHash = previewHashOf(`${next.subject}\n\n${next.body}`);
      const res = await db.radarAction.updateMany({
        where: { id: row.id, status: "draft" },
        data: {
          payload: next,
          previewHash,
          summary:
            `Email draft to ${next.to ?? "a contact"}: ${next.subject}`.slice(
              0,
              200,
            ),
        },
      });
      if (res.count === 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Draft just changed",
        });
      }
      return { actionId: row.id, previewHash };
    }

    if (row.kind === "linkedin_touch") {
      const current = parseLinkedinTouch(row.payload);
      if (!current) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Draft is unreadable",
        });
      }
      const text = input.text?.trim() ?? current.text;
      const next = { ...current, text };
      const previewHash = previewHashOf(text ?? "");
      const res = await db.radarAction.updateMany({
        where: { id: row.id, status: "draft" },
        data: { payload: next, previewHash },
      });
      if (res.count === 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Draft just changed",
        });
      }
      return { actionId: row.id, previewHash };
    }

    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Only email and LinkedIn drafts can be edited",
    });
  });
