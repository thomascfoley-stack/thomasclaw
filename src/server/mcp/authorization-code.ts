import { randomBytes } from "node:crypto";
import { CODE_TTL_SECONDS, authorizeRedirect } from "./oauth-policy";

// Authorization codes for the MCP connector. The consent screen issues them;
// Better Auth's mcp plugin redeems them at /api/auth/mcp/token, which reads
// the verification row by its identifier (the code) and expects exactly this
// value shape. oauth-flow.test.ts redeems a code through the real token
// endpoint, so a Better Auth upgrade that changes the shape fails there.

export type AuthorizationCodeValue = {
  clientId: string;
  redirectURI: string;
  scope: string[];
  userId: string;
  authTime: number;
  requireConsent: false;
  state: string | null;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  nonce: string | undefined;
};

export function authorizationCodeValue(params: {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  userId: string;
  authTime: Date;
  state: string | undefined;
  codeChallenge: string;
}): AuthorizationCodeValue {
  return {
    clientId: params.clientId,
    redirectURI: params.redirectUri,
    scope: params.scopes,
    userId: params.userId,
    authTime: params.authTime.getTime(),
    // Consent was given on our screen before the code existed.
    requireConsent: false,
    state: params.state ?? null,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: "S256",
    nonce: undefined,
  };
}

// Better Auth's internal adapter (auth.$context), narrowed to what we use.
export type VerificationWriter = {
  createVerificationValue(data: {
    identifier: string;
    value: string;
    expiresAt: Date;
  }): Promise<{ id: string }>;
};

// Stores a single-use code and returns where to send the browser: the
// client's registered redirect URI with the code and the client's state.
export async function issueAuthorizationCode(
  writer: VerificationWriter,
  params: {
    clientId: string;
    redirectUri: string;
    scopes: string[];
    userId: string;
    authTime: Date;
    state: string | undefined;
    codeChallenge: string;
    now?: Date;
  },
): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  const now = params.now ?? new Date();
  await writer.createVerificationValue({
    identifier: code,
    value: JSON.stringify(authorizationCodeValue(params)),
    expiresAt: new Date(now.getTime() + CODE_TTL_SECONDS * 1000),
  });
  return authorizeRedirect(params.redirectUri, {
    code,
    state: params.state,
  });
}
