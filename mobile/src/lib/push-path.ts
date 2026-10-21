// Notification payloads come from the server, but a tap must only ever move
// within the app: accept an in-app path ("/", "/brief"), nothing with a
// scheme, host or protocol-relative prefix.
const KNOWN_PATHS = new Set(["/", "/brief", "/settings"]);

export function notificationPath(data: unknown): string | null {
  if (typeof data !== "object" || data === null || !("url" in data)) {
    return null;
  }
  const url = (data as { url: unknown }).url;
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//")) {
    return null;
  }
  const path = url.split(/[?#]/)[0] ?? "";
  return KNOWN_PATHS.has(path) ? path : null;
}
