import { router } from "~/server/api/trpc";
import { registerDevice } from "./registerDevice";
import { unregisterDevice } from "./unregisterDevice";

export const devicesRouter = router({
  register: registerDevice,
  unregister: unregisterDevice,
});
