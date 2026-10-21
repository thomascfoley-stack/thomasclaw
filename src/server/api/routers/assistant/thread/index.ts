import { router } from "~/server/api/trpc";
import { ensureThread } from "./ensureThread";
import { getThreadSettings } from "./getThreadSettings";
import { openThread } from "./openThread";
import { setTelegramRouting } from "./setTelegramRouting";

export const threadRouter = router({
  open: openThread,
  ensure: ensureThread,
  settings: getThreadSettings,
  setTelegramRouting,
});
