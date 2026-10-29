import { protectedProcedure } from "~/server/api/trpc";
import { listSeatsForUser } from "~/server/office/spaces/seats";

// Every seat the viewer holds across spaces: the "shared" plaques in their
// own office and the seat controls on a bot's panel.
export const mySeats = protectedProcedure.query(({ ctx }) =>
  listSeatsForUser(ctx.session.user.id),
);
