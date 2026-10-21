import { describe, expect, it } from "vitest";
import { withoutAuthTokenHeader } from "./strip-auth-token";

describe("withoutAuthTokenHeader", () => {
  it("drops the bearer token header but keeps every cookie", async () => {
    const headers = new Headers();
    headers.append("set-cookie", "better-auth.session_token=abc.sig; HttpOnly");
    headers.append("set-cookie", "better-auth.session_data=xyz; HttpOnly");
    headers.set("set-auth-token", "abc.sig");
    headers.set("access-control-expose-headers", "set-auth-token");
    const handler = withoutAuthTokenHeader(async () =>
      Response.json({ ok: true }, { status: 200, headers }),
    );

    const res = await handler(new Request("http://localhost/api/auth/sign-in"));

    expect(res.headers.has("set-auth-token")).toBe(false);
    expect(res.headers.has("access-control-expose-headers")).toBe(false);
    expect(res.headers.getSetCookie()).toHaveLength(2);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("keeps other exposed headers", async () => {
    const handler = withoutAuthTokenHeader(
      async () =>
        new Response(null, {
          status: 204,
          headers: {
            "set-auth-token": "t",
            "access-control-expose-headers": "x-request-id, set-auth-token",
          },
        }),
    );
    const res = await handler(new Request("http://localhost/api/auth/x"));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-expose-headers")).toBe(
      "x-request-id",
    );
  });

  it("passes responses without the header through untouched", async () => {
    const original = new Response("hi", {
      status: 302,
      headers: { location: "/" },
    });
    const handler = withoutAuthTokenHeader(async () => original);
    expect(await handler(new Request("http://localhost/api/auth/x"))).toBe(
      original,
    );
  });
});
