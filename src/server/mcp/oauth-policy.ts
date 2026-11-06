// The MCP connector's OAuth rules, as pure functions: which redirect URIs a
// client may register, which scopes a grant carries, and the discovery
// documents (RFC 9728 protected resource, RFC 8414 authorization server).
// Everything is built from the request's origin, so the same code answers on
// the production alias, a preview URL and localhost.

export const MCP_PATH = "/api/mcp";
// The consent screen is the authorization endpoint: the only place a code is
// issued (Better Auth's own /mcp/authorize redirects here).
export const AUTHORIZE_PATH = "/oauth/authorize";
export const TOKEN_PATH = "/api/auth/mcp/token";
export const REGISTER_PATH = "/api/auth/mcp/register";

export const MCP_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
] as const;

// claude.ai, Claude Desktop and the mobile apps all use this callback; the
// claude.com twin is listed so a domain move doesn't break connecting.
export const CLAUDE_REDIRECT_URIS: readonly string[] = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
];

export const CODE_TTL_SECONDS = 300;
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
// A refreshed-away refresh token keeps working this long, so two refreshes
// racing each other don't disconnect the client.
export const REFRESH_GRACE_SECONDS = 60;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

export function mcpResourceUrl(origin: string): string {
  return `${trimTrailingSlash(origin)}${MCP_PATH}`;
}

export function parseRedirectList(csv: string | undefined): string[] {
  return (csv ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// Claude's callback, any loopback address (Claude Code, the MCP Inspector) or
// an https URI the owner listed in MCP_OAUTH_REDIRECT_URIS. Anything else is
// refused at registration, so a token can only ever be delivered there.
export function isAllowedRedirectUri(
  uri: string,
  extra: readonly string[],
): boolean {
  // Better Auth stores a client's redirect URIs comma-joined.
  if (uri.includes(",")) return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (CLAUDE_REDIRECT_URIS.includes(uri)) return true;
  if (extra.includes(uri)) return url.protocol === "https:";
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    isLoopbackHost(url.hostname)
  );
}

// What a consented grant carries: the requested scopes we know, plus
// offline_access so the client gets a refresh token and stays connected.
export function grantedScopes(requested: string | undefined): string[] {
  const asked = new Set((requested ?? "").split(/\s+/).filter(Boolean));
  asked.add("offline_access");
  return MCP_SCOPES.filter((scope) => asked.has(scope));
}

// RFC 8707: a client naming a resource must name this MCP endpoint.
export function resourceMatches(
  resource: string | undefined,
  origin: string,
): boolean {
  if (!resource) return true;
  return trimTrailingSlash(resource) === mcpResourceUrl(origin);
}

export function authorizeRedirect(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

export type ProtectedResourceMetadata = {
  resource: string;
  authorization_servers: string[];
  scopes_supported: string[];
  bearer_methods_supported: string[];
  resource_name: string;
};

export function protectedResourceMetadata(
  origin: string,
): ProtectedResourceMetadata {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [trimTrailingSlash(origin)],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "ThomasClaw memory",
  };
}

export type AuthorizationServerMetadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
  scopes_supported: string[];
  response_types_supported: string[];
  response_modes_supported: string[];
  grant_types_supported: string[];
  token_endpoint_auth_methods_supported: string[];
  code_challenge_methods_supported: string[];
};

// No client_id_metadata_document_supported: Claude then registers itself
// (DCR) against registration_endpoint.
export function authorizationServerMetadata(
  origin: string,
): AuthorizationServerMetadata {
  const base = trimTrailingSlash(origin);
  return {
    issuer: base,
    authorization_endpoint: `${base}${AUTHORIZE_PATH}`,
    token_endpoint: `${base}${TOKEN_PATH}`,
    registration_endpoint: `${base}${REGISTER_PATH}`,
    scopes_supported: [...MCP_SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    code_challenge_methods_supported: ["S256"],
  };
}

// The site's own origin from the request headers (Vercel and Next's dev
// server both set x-forwarded-*). Used for discovery URLs and the resource
// check, so they always name the host the client is talking to.
export function originFromHeaders(headers: Headers): string | null {
  const host = (headers.get("x-forwarded-host") ?? headers.get("host"))
    ?.split(",")[0]
    ?.trim();
  if (!host) return null;
  const hostname = host.replace(/:\d+$/, "");
  const proto =
    headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
    (isLoopbackHost(hostname) ? "http" : "https");
  return `${proto}://${host}`;
}
