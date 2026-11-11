import { mcp } from "better-auth/plugins";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTHORIZE_PATH,
  CODE_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from "./oauth-policy";

// Better Auth's mcp plugin as the connector uses it: dynamic client
// registration (/api/auth/mcp/register), the token endpoint with PKCE and
// refresh (/api/auth/mcp/token) and the oauth_* tables. Authorization goes
// through our consent screen (oauth-hooks.ts redirects the plugin's own).
export function mcpOAuthPlugin() {
  return mcp({
    loginPage: AUTHORIZE_PATH,
    oidcConfig: {
      loginPage: AUTHORIZE_PATH,
      consentPage: AUTHORIZE_PATH,
      requirePKCE: true,
      allowPlainCodeChallengeMethod: false,
      codeExpiresIn: CODE_TTL_SECONDS,
      accessTokenExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenExpiresIn: REFRESH_TOKEN_TTL_SECONDS,
    },
  });
}
