import { router } from "~/server/api/trpc";
import { connectFeed } from "./connectFeed";
import { disconnectFeed } from "./disconnectFeed";
import { getFeed } from "./getFeed";
import { getOffice } from "./getOffice";

export const officeRouter = router({
  getOffice,
  getFeed,
  connectFeed,
  disconnectFeed,
});
