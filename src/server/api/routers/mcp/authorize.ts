import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { env } from "~/env";
import { protectedProcedure } from "~/server/api/trpc";
import { auth, userPassesSignInGate } from "~/server/auth";
import { db } from "~/server/clients/db";
import { recordActivity } from "~/server/api/routers/trustclaw/activity-memory";
import { issueAuthorizationCode } from "~/server/mcp/authorization-code";
import { checkAuthorizeRequest } from "~/server/mcp/authorize-request";
import {
  authorizeRedirect,
  originFromHeaders,
} from "~/server/mcp/oauth-policy";
import { authorizeInput, type AuthorizeOutput } from "./authorize.schema";

// Approve or deny an MCP client's request for the user's memory. Approving
// issues the authorization code (the only place one is issued) for the
// signed-in user; the sign-in gate is re-checked here, so the consent screen
// enforces ALLOWED_EMAIL_DOMAINS and AUTH_DOMAIN_LOCK like a sign-in does.
export const authorize = protectedProcedure
  .input(authorizeInput)
  .mutation(async ({ ctx, input }): Promise<AuthorizeOutput> => {
    const origin = originFromHeaders(ctx.headers) ?? env.NEXT_PUBLIC_APP_URL;
    const check = await checkAuthorizeRequest(input, origin);
    if (!check.ok) {
      if (check.redirect) return { redirectTo: check.redirect };
      throw new TRPCError({ code: "BAD_REQUEST", message: check.description });
    }
    const request = check.request;

    if (input.decision === "deny") {
      return {
        redirectTo: authorizeRedirect(request.redirectUri, {
          error: "access_denied",
          error_description: "The user declined.",
          state: request.state,
        }),
      };
    }

    const user = ctx.session.user;
    if (!userPassesSignInGate(user)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "This account can't sign in to ThomasClaw, so it can't connect apps.",
      });
    }
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Finish setting up ThomasClaw first, then connect again.",
      });
    }

    const authContext = await auth.$context;
    const redirectTo = await issueAuthorizationCode(authContext.internalAdapter, {
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      scopes: request.scopes,
      userId: user.id,
      authTime: ctx.session.session.createdAt,
      state: request.state,
      codeChallenge: request.codeChallenge,
    });
    await db.oauthConsent.create({
      data: {
        id: randomUUID(),
        clientId: request.clientId,
        userId: user.id,
        scopes: request.scopes.join(" "),
        consentGiven: true,
      },
    });
    recordActivity(instance.id, {
      kind: "integration",
      key: `mcp_client_${request.clientId}`,
      title: `Connected ${request.clientName} to memory (MCP connector)`,
      text: `${request.clientName} can search memories and knowledge and save new memories through ${origin}/api/mcp.`,
    });
    return { redirectTo };
  });
