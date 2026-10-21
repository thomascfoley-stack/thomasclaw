import { getBriefSchedule } from "~/server/assistant/brief/schedule";
import { briefScheduleView } from "~/server/assistant/brief/schedule.schema";
import { assistantProcedure } from "../assistant-procedure";

export const getSchedule = assistantProcedure
  .output(briefScheduleView)
  .query(({ ctx }) => getBriefSchedule(ctx.session.user.id));
