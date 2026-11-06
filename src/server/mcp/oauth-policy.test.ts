import { describe, expect, it } from "vitest";
import {
  authorizationServerMetadata,
  grantedScopes,
  isAllowedRedirectUri,
  originFromHeaders,
  protectedResourceMetadata,
  resourceMatches,
} from "./oauth-policy";

describe("isAllowedRedirectUri", () => {
  it("allows Claude's callback and loopback clients", () => {
    expect(isAllowedRedirectUri("https://claude.ai/api/mcp/auth_callback", [])).toBe(true);
    expect(isAllowedRedirectUri("https://claude.com/api/mcp/auth_callback", [])).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:6274/oauth/callback", [])).toBe(true);
    expect(isAllowedRedirectUri("http://127.0.0.1:5000/callback", [])).toBe(true);
    expect(isAllowedRedirectUri("http://[::1]:5000/callback", [])).toBe(true);
  });

  it("allows only https URIs the owner listed", () => {
    const extra = ["https://chatgpt.com/connector_platform_oauth_redirect", "http://x.example/cb"];
    expect(isAllowedRedirectUri(extra[0]!, extra)).toBe(true);
    expect(isAllowedRedirectUri(extra[1]!, extra)).toBe(false);
  });

  it("refuses everything else", () => {
    for (const uri of [
      "https://evil.example.com/callback",
      "http://claude.ai/api/mcp/auth_callback",
      "https://claude.ai/api/mcp/auth_callback/../evil",
      "https://claude.ai.evil.example/api/mcp/auth_callback",
      "https://claude.ai/api/mcp/auth_callback#frag",
      "http://localhost.evil.example/callback",
      "https://user:pw@localhost/callback",
      "http://localhost/a,https://evil.example",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(isAllowedRedirectUri(uri, []), uri).toBe(false);
    }
  });
});

describe("grantedScopes", () => {
  it("keeps known scopes and always grants offline_access", () => {
    expect(grantedScopes(undefined)).toEqual(["offline_access"]);
    expect(grantedScopes("openid email admin:everything")).toEqual([
      "openid",
      "email",
      "offline_access",
    ]);
  });
});

describe("resourceMatches", () => {
  it("accepts no resource or this server's MCP endpoint only", () => {
    const origin = "https://app.example.com";
    expect(resourceMatches(undefined, origin)).toBe(true);
    expect(resourceMatches("https://app.example.com/api/mcp", origin)).toBe(true);
    expect(resourceMatches("https://app.example.com/api/mcp/", origin)).toBe(true);
    expect(resourceMatches("https://other.example.com/api/mcp", origin)).toBe(false);
    expect(resourceMatches("https://app.example.com/", origin)).toBe(false);
  });
});

describe("discovery metadata", () => {
  it("names the exact MCP URL as the resource and this origin as issuer", () => {
    const origin = "https://thomasclaw.example.com";
    const prm = protectedResourceMetadata(origin);
    expect(prm.resource).toBe("https://thomasclaw.example.com/api/mcp");
    expect(prm.authorization_servers).toEqual([origin]);
    const as = authorizationServerMetadata(origin);
    expect(as.issuer).toBe(origin);
    expect(as.authorization_endpoint).toBe(`${origin}/oauth/authorize`);
    expect(as.token_endpoint).toBe(`${origin}/api/auth/mcp/token`);
    expect(as.registration_endpoint).toBe(`${origin}/api/auth/mcp/register`);
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.token_endpoint_auth_methods_supported).toContain("none");
  });
});

describe("originFromHeaders", () => {
  it("prefers forwarded host and proto, defaults loopback to http", () => {
    expect(
      originFromHeaders(
        new Headers({ "x-forwarded-host": "a.example.com", "x-forwarded-proto": "https", host: "internal" }),
      ),
    ).toBe("https://a.example.com");
    expect(originFromHeaders(new Headers({ host: "localhost:3000" }))).toBe(
      "http://localhost:3000",
    );
    expect(originFromHeaders(new Headers({ host: "b.example.com" }))).toBe(
      "https://b.example.com",
    );
    expect(originFromHeaders(new Headers())).toBeNull();
  });
});
