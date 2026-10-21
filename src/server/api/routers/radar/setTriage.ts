import { TRPCError } from "@trpc/server";
import moment from "moment-timezone";
import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { createAction } from "~/server/radar/actions";
import { RADAR_TIMING } from "~/server/radar/config";
import { setTriageInput } from "./setTriage.schema";

const DAY_MS = 86_400_000;

export const setTriage = radarProcedure
  .input(setTriageInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    const now = new Date();
    const notes: string[] = [];
    const data: {
      triageStatus?: string | null;
      snoozedUntil?: Date | null;
      triageUpdatedAt?: Date;
      triageByEmail?: string;
      ownerEmail?: string | null;
    } = {};

    if (input.status === "snoozed") {
      const until = input.until ?? new Date(now.getTime() + 7 * DAY_MS);
      if (until.getTime() <= now.getTime()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Snooze until a time in the future",
        });
      }
      Object.assign(data, {
        triageStatus: "snoozed",
        snoozedUntil: until,
        triageUpdatedAt: now,
        triageByEmail: me.email,
      });
      notes.push(
        `Snoozed until ${moment(until).tz(RADAR_TIMING.timeZone).format("MMM D")}`,
      );
    } else if (input.status === "done") {
      Object.assign(data, {
        triageStatus: "done",
        snoozedUntil: null,
        triageUpdatedAt: now,
        triageByEmail: me.email,
      });
      notes.push("Marked done");
    } else if (input.status === "open") {
      Object.assign(data, {
        triageStatus: null,
        snoozedUntil: null,
        triageUpdatedAt: now,
        triageByEmail: me.email,
      });
      notes.push("Reopened");
    }
    if (input.ownerEmail !== undefined) {
      data.ownerEmail = input.ownerEmail;
      notes.push(
        input.ownerEmail ? `Owner set to ${input.ownerEmail}` : "Owner cleared",
      );
    }

    const res = await db.radarCompany.updateMany({
      where: { id: input.companyId, excludedAs: null },
      data,
    });
    if (res.count === 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Company not found" });
    }
    const summary = notes.join(" · ");
    await createAction({
      kind: "note",
      riskClass: "r2",
      status: "done_manually",
      companyId: input.companyId,
      payload: { text: summary },
      summary,
      actor: { userId: me.id, email: me.email },
    });
    return { companyId: input.companyId, summary };
  });
