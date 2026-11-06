import "server-only";
import { db } from "~/server/clients/db";
import { userPassesSignInGate } from "~/server/auth";
import { isCompanyMember } from "~/server/company/access";
import { displayName } from "./authorize-request";

// Who an MCP request acts for. Everything here comes from the access token's
// row, never from the request body: tools read the user's instance (and so
// their HydraDB collection) from this, and nothing a client sends can name
// another one.
export type McpPrincipal = {
  userId: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  instanceId: string;
  clientId: string;
  clientName: string;
  isEmployee: boolean;
};

export type PrincipalResult =
  | { ok: true; principal: McpPrincipal }
  | {
      ok: false;
      status: 401 | 403;
      // RFC 6750: set when a token was presented but can't be used.
      error: "invalid_token" | null;
      description: string;
    };

const BEARER = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/i;

export function bearerToken(header: string | null): string | null {
  const match = header?.trim().match(BEARER);
  return match?.[1] ?? null;
}

export async function resolveMcpPrincipal(
  authorization: string | null,
  now: Date = new Date(),
): Promise<PrincipalResult> {
  const token = bearerToken(authorization);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: null,
      description: "Sign in to ThomasClaw to use this connector.",
    };
  }

  const row = await db.oauthAccessToken.findUnique({
    where: { accessToken: token },
    select: {
      clientId: true,
      accessTokenExpiresAt: true,
      client: { select: { name: true, disabled: true } },
      user: {
        select: {
          id: true,
          email: true,
          emailVerified: true,
          name: true,
          instances: { select: { id: true }, take: 1 },
        },
      },
    },
  });

  const invalid = (description: string): PrincipalResult => ({
    ok: false,
    status: 401,
    error: "invalid_token",
    description,
  });

  if (!row?.user) return invalid("The access token is not valid.");
  if (row.accessTokenExpiresAt.getTime() <= now.getTime()) {
    return invalid("The access token has expired.");
  }
  if (row.client.disabled) return invalid("This client has been disabled.");
  const user = row.user;
  if (!userPassesSignInGate(user)) {
    return invalid("This account can no longer sign in to ThomasClaw.");
  }
  const instance = user.instances[0];
  if (!instance) {
    return {
      ok: false,
      status: 403,
      error: null,
      description: "Open ThomasClaw once to finish setting up, then reconnect.",
    };
  }

  return {
    ok: true,
    principal: {
      userId: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      name: user.name,
      instanceId: instance.id,
      clientId: row.clientId,
      clientName: displayName(row.client.name),
      isEmployee: isCompanyMember(user),
    },
  };
}
