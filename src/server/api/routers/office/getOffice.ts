import { protectedProcedure } from "~/server/api/trpc";
import { loadOffice } from "~/server/office/load-office";

// Every desk on the Bot Office floor: this app's agents, built live from
// their rows, plus the connected feed's last snapshot.
export const getOffice = protectedProcedure.query(({ ctx }) =>
  loadOffice(ctx.session.user.id),
);
