import { router } from "~/server/api/trpc";
import { getThreadSettings } from "./getThreadSettings";
import { openThread } from "./openThread";
import { setTelegramRouting } from "./setTelegramRouting";

export const threadRouter = router({
  open: openThread,
  settings: getThreadSettings,
  setTelegramRouting,
});
