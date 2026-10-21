import { instanceIdForUser } from "~/server/api/routers/trustclaw/knowledge-service";
import { registerPushDevice } from "~/server/assistant/push/devices";
import { registerDeviceInput } from "~/server/assistant/push/devices.schema";
import { assistantProcedure } from "../assistant-procedure";

export const registerDevice = assistantProcedure
  .input(registerDeviceInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    await registerPushDevice(instanceId, input);
    return { ok: true as const };
  });
