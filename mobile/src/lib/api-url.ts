// The server the app talks to. Store builds bake in EXPO_PUBLIC_API_URL
// (eas.json); a self-hoster can point the app at their own server on the
// sign-in screen.
export const DEFAULT_API_URL = "https://thomasclaw-liard.vercel.app";

const LOCAL_HOST =
  /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/i;

// Origin only, https required. Plain http is accepted for a server on the
// local network (a Mac mini at home, a dev machine), where TLS is rare.
export function normalizeApiUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && LOCAL_HOST.test(url.hostname)) {
    return url.origin;
  }
  return null;
}
