// The bearer plugin copies the session token into a `set-auth-token` header
// on every response that sets the session cookie. The web app never needs it
// (its session is the httpOnly cookie) and the native app takes its token
// from /device/token's body, so drop it: page scripts must not be able to
// read the session token from a sign-in response.
export const AUTH_TOKEN_HEADER = "set-auth-token";

export function withoutAuthTokenHeader(
  handler: (request: Request) => Promise<Response>,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const response = await handler(request);
    if (!response.headers.has(AUTH_TOKEN_HEADER)) return response;
    const headers = new Headers(response.headers);
    headers.delete(AUTH_TOKEN_HEADER);
    const exposed = headers
      .get("access-control-expose-headers")
      ?.split(",")
      .map((name) => name.trim())
      .filter((name) => name && name.toLowerCase() !== AUTH_TOKEN_HEADER);
    if (exposed?.length) {
      headers.set("access-control-expose-headers", exposed.join(", "));
    } else {
      headers.delete("access-control-expose-headers");
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
