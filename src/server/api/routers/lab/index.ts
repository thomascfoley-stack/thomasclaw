import { router } from "~/server/api/trpc";
import { getChart } from "./getChart";
import { getSummary } from "./getSummary";
import { list } from "./list";
import { replay } from "./replay";
import { run } from "./run";

// The Lab (src/server/lab): graph retrieval against vector-only search over
// the same HydraDB data, one comparison per row.
export const labRouter = router({
  getSummary,
  getChart,
  list,
  run,
  replay,
});
