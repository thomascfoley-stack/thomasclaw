import "server-only";
import { db } from "~/server/clients/db";
import type { AuthorizeRequestInput } from "./authorize-request.schema";
import {
  authorizeRedirect,
  grantedScopes,
  resourceMatches,
} from "./oauth-policy";

export type AuthorizeRequest = {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | undefined;
  scopes: string[];
};

export type AuthorizeCheck =
  | { ok: true; request: AuthorizeRequest }
  | {
      ok: false;
      description: string;
      // Where to send the error, once the redirect URI is known to be the
      // client's own; null means show it here and never redirect.
      redirect: string | null;
    };

const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;

export function displayName(name: string | null | undefined): string {
  const trimmed = name?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : "An MCP client";
}

// Checks an authorization request against the registered client. Until the
// redirect URI is proven to be one the client registered, errors are shown on
// our page, never redirected (no open redirect).
export async function checkAuthorizeRequest(
  input: AuthorizeRequestInput,
  origin: string,
): Promise<AuthorizeCheck> {
  const clientId = input.client_id?.trim();
  const redirectUri = input.redirect_uri?.trim();
  if (!clientId || !redirectUri) {
    return {
      ok: false,
      description: "This connection link is missing its client or callback.",
      redirect: null,
    };
  }
  const client = await db.oauthApplication.findUnique({
    where: { clientId },
    select: { name: true, redirectUrls: true, disabled: true },
  });
  if (!client || client.disabled) {
    return {
      ok: false,
      description:
        "This app isn't registered with ThomasClaw. Start connecting again from the app.",
      redirect: null,
    };
  }
  if (!client.redirectUrls.split(",").includes(redirectUri)) {
    return {
      ok: false,
      description: "The callback address doesn't match this app's registration.",
      redirect: null,
    };
  }

  const fail = (error: string, description: string): AuthorizeCheck => ({
    ok: false,
    description,
    redirect: authorizeRedirect(redirectUri, {
      error,
      error_description: description,
      state: input.state,
    }),
  });

  if (input.response_type !== "code") {
    return fail("unsupported_response_type", "Only response_type=code is supported.");
  }
  if (
    input.code_challenge_method !== "S256" ||
    !input.code_challenge ||
    !PKCE_CHALLENGE.test(input.code_challenge)
  ) {
    return fail("invalid_request", "PKCE with S256 is required.");
  }
  if (!resourceMatches(input.resource, origin)) {
    return fail("invalid_target", "This server only issues tokens for its own MCP endpoint.");
  }

  return {
    ok: true,
    request: {
      clientId,
      clientName: displayName(client.name),
      redirectUri,
      codeChallenge: input.code_challenge,
      state: input.state,
      scopes: grantedScopes(input.scope),
    },
  };
}
