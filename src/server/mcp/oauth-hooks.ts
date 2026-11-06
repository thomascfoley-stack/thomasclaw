import { z } from "zod";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { env } from "~/env";
import {
  AUTHORIZE_PATH,
  REFRESH_GRACE_SECONDS,
  isAllowedRedirectUri,
  parseRedirectList,
} from "./oauth-policy";

// Better Auth hooks that narrow the mcp plugin to what the connector needs.
//
// Before:
//  - /mcp/authorize never issues a code itself (it would, silently, for any
//    signed-in user): it sends the browser to our consent screen instead.
//  - /oauth2/consent and /mcp/get-session are closed. Codes come only from the
//    consent screen, and get-session would hand a refresh token to anyone
//    holding an access token.
//  - /mcp/register only accepts redirect URIs on the allow-list
//    (oauth-policy.ts), so a token can only be delivered to Claude, a
//    loopback client or an address the owner listed.
// After (/mcp/token): a refresh retires the refresh token it used (it keeps
// working for REFRESH_GRACE_SECONDS so racing refreshes don't disconnect the
// client) and drops that user's expired rows.

const CLOSED_PATHS = new Set(["/oauth2/consent", "/mcp/get-session"]);

const registerBody = z.object({
  redirect_uris: z.array(z.string()).default([]),
});

const tokenGrant = z.object({
  grant_type: z.string(),
  refresh_token: z.string().optional(),
});

const issuedTokens = z.object({ access_token: z.string() });
const issuedTokensResponse = z.union([
  issuedTokens,
  z.object({ _flag: z.literal("json"), body: issuedTokens }),
]);

type TokenRow = { id: string; userId: string | null; refreshTokenExpiresAt: Date };

function queryString(query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string") params.set(key, value);
  }
  return params.toString();
}

export const mcpOAuthBeforeHook = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/mcp/authorize") {
    const query = queryString(ctx.query ?? {});
    throw ctx.redirect(`${AUTHORIZE_PATH}${query ? `?${query}` : ""}`);
  }
  if (CLOSED_PATHS.has(ctx.path)) {
    throw new APIError("NOT_FOUND");
  }
  if (ctx.path === "/mcp/register") {
    const parsed = registerBody.safeParse(ctx.body);
    const uris = parsed.success ? parsed.data.redirect_uris : [];
    const extra = parseRedirectList(env.MCP_OAUTH_REDIRECT_URIS);
    if (uris.length === 0 || !uris.every((u) => isAllowedRedirectUri(u, extra))) {
      throw new APIError("BAD_REQUEST", {
        error: "invalid_redirect_uri",
        error_description:
          "This server only redirects to Claude (https://claude.ai/api/mcp/auth_callback), loopback addresses, or URIs its owner allowed.",
      });
    }
  }
});

export const mcpOAuthAfterHook = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/mcp/token") return;
  const returned = ctx.context.returned;
  if (returned instanceof APIError) return;

  const grant = tokenGrant.safeParse(ctx.body);
  if (
    !grant.success ||
    grant.data.grant_type !== "refresh_token" ||
    !grant.data.refresh_token ||
    !issuedTokensResponse.safeParse(returned).success
  ) {
    return;
  }

  // Housekeeping must never fail a token response that already succeeded.
  try {
    const adapter = ctx.context.adapter;
    const now = new Date();
    const old = await adapter.findOne<TokenRow>({
      model: "oauthAccessToken",
      where: [{ field: "refreshToken", value: grant.data.refresh_token }],
    });
    if (!old) return;
    const graceEnd = new Date(now.getTime() + REFRESH_GRACE_SECONDS * 1000);
    if (new Date(old.refreshTokenExpiresAt) > graceEnd) {
      await adapter.update({
        model: "oauthAccessToken",
        where: [{ field: "id", value: old.id }],
        update: { refreshTokenExpiresAt: graceEnd },
      });
    }
    if (old.userId) {
      await adapter.deleteMany({
        model: "oauthAccessToken",
        where: [
          { field: "userId", value: old.userId },
          { field: "refreshTokenExpiresAt", value: now, operator: "lt" },
        ],
      });
    }
  } catch (error) {
    console.error(
      `[mcp-oauth] refresh housekeeping failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
});
