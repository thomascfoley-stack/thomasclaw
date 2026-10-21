import { router } from "~/server/api/trpc";
import { confirmLink } from "./confirmLink";
import { createLinkCode } from "./createLinkCode";
import { getLinkState } from "./getLinkState";
import { rejectLink } from "./rejectLink";
import { unlink } from "./unlink";

export const whatsappRouter = router({
  linkState: getLinkState,
  createLinkCode,
  confirmLink,
  rejectLink,
  unlink,
});
