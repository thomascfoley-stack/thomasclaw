import { router } from "~/server/api/trpc";
import { chatHistory, importChatHistory } from "./chatHistory";
import { enableSource } from "./enableSource";
import { getInventory } from "./getInventory";
import { listSlackChannels } from "./listSlackChannels";
import { listSources } from "./listSources";
import { pauseSource } from "./pauseSource";
import { removeSource } from "./removeSource";
import { resumeSource } from "./resumeSource";
import { setCompanyShare } from "./setCompanyShare";
import { syncSourceNow } from "./syncSourceNow";
import { updateSource } from "./updateSource";

export const sourcesRouter = router({
  list: listSources,
  inventory: getInventory,
  slackChannels: listSlackChannels,
  enable: enableSource,
  update: updateSource,
  pause: pauseSource,
  resume: resumeSource,
  syncNow: syncSourceNow,
  remove: removeSource,
  setCompanyShare,
  chatHistory,
  importChatHistory,
});
