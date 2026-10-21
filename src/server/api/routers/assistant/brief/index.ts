import { router } from "~/server/api/trpc";
import { getSchedule } from "./getSchedule";
import { setSchedule } from "./setSchedule";

export const briefRouter = router({ getSchedule, setSchedule });
