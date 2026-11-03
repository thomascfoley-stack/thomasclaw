import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod";
import { auth } from "~/server/auth";
import { isRadarUser } from "~/server/radar/access";
import { isSdrUser } from "~/server/sdr/access";

// Context creation
export const createTRPCContext = async (opts: { headers: Headers }) => {
  const session = await auth.api.getSession({ headers: opts.headers });

  return {
    headers: opts.headers,
    session,
  };
};

// tRPC initialization
const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  sse: {
    maxDurationMs: 50_000, // Close gracefully before Vercel's serverless function timeout
    ping: {
      enabled: true,
      intervalMs: 15_000,
    },
    client: {
      reconnectAfterInactivityMs: 20_000,
    },
  },
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

export const createCallerFactory = t.createCallerFactory;
export const router = t.router;

const authMiddleware = t.middleware(async ({ next, ctx }) => {
  if (!ctx.session) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }

  return next({
    ctx: {
      ...ctx,
      session: ctx.session,
    },
  });
});

/** Public procedure - session may be null. Use for unauthenticated endpoints. */
export const publicProcedure = t.procedure;

/** Protected procedure - session guaranteed. Throws UNAUTHORIZED if no session. */
export const protectedProcedure = t.procedure.use(authMiddleware);

/**
 * Competitor Radar procedure (docs/competitor-radar.md, D12). Protected, plus
 * the Radar gate: a verified email on the Radar allow-list (and, in
 * production, the app-wide auth lock). Throws FORBIDDEN otherwise.
 */
export const radarProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!isRadarUser(ctx.session.user)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Radar is limited to verified HydraDB accounts.",
    });
  }
  return next({ ctx });
});

/**
 * HydraDB SDR procedure (docs/sdr.md). Protected, plus the SDR gate:
 * SDR_ENABLED, an email on SDR_ALLOWED_EMAILS / SDR_ALLOWED_EMAIL_DOMAINS, a
 * verified email and, in production, the app-wide auth lock. NOT_FOUND
 * otherwise, so the feature does not announce itself.
 */
export const sdrProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!isSdrUser(ctx.session.user)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Not found." });
  }
  return next({ ctx });
});
