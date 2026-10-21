import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { unregisterPushDevice } from "~/server/assistant/push/devices";
import { unregisterDeviceInput } from "~/server/assistant/push/devices.schema";
import { assistantProcedure } from "../assistant-procedure";

export const unregisterDevice = assistantProcedure
  .input(unregisterDeviceInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    await unregisterPushDevice(instanceId, input);
    return { ok: true as const };
  });
