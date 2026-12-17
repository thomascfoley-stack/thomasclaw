import { afterEach, expect, it, vi } from "vitest";
import nextConfig from "../../next.config.js";

afterEach(() => vi.unstubAllEnvs());

async function sent(): Promise<Map<string, string>> {
  vi.stubEnv("NODE_ENV", "production");
  const rules = await nextConfig.headers!();
  const everywhere = rules.find((rule) => rule.source === "/:path*")!;
  return new Map(everywhere.headers.map(({ key, value }) => [key, value]));
}

it("lets a page load from nowhere that text in an answer could choose", async () => {
  const headers = await sent();
  const policy = new Map(
    (headers.get("Content-Security-Policy") ?? "")
      .split("; ")
      .map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1)]),
  );
  // What next/image may fetch on the site's behalf is the same list.
  const logos = nextConfig.images!.remotePatterns!.map(
    ({ protocol, hostname }) => `${protocol}://${hostname}`,
  );
  expect(policy.get("img-src")).toEqual(["'self'", "data:", ...logos]);
  expect(policy.get("media-src")).toEqual(["'self'", "blob:", "data:"]);
  expect(policy.get("font-src")).toEqual(["'self'", "data:"]);
  expect(policy.get("default-src")).toEqual(["'self'"]);
  expect(headers.get("X-DNS-Prefetch-Control")).toBe("off");
});
