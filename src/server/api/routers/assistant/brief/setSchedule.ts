import { setBriefSchedule } from "~/server/assistant/brief/schedule";
import {
  briefScheduleView,
  setBriefScheduleInput,
} from "~/server/assistant/brief/schedule.schema";
import { assistantProcedure } from "../assistant-procedure";

export const setSchedule = assistantProcedure
  .input(setBriefScheduleInput)
  .output(briefScheduleView)
  .mutation(({ ctx, input }) => setBriefSchedule(ctx.session.user.id, input));
