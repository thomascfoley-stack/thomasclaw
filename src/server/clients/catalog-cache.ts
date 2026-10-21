import type { z } from "zod";
import { getRedis } from "~/server/clients/redis";

// Shared cache for live model catalogs (Anthropic's Models API, the house
// providers' /models lists): memory first, then Redis, then the loader. A
// failed load serves the fallback and is retried sooner than a good one is
// refreshed, so a provider outage can't hide new models for long.

const MEMORY_CACHE_LIMIT = 1_000;

export function createCatalogCache<T>(options: {
  // Redis key prefix and log tag.
  name: string;
  schema: z.ZodType<T>;
  ttlSeconds: number;
  failureTtlSeconds: number;
}) {
  const memory = new Map<
    string,
    { value: T; live: boolean; expiresAt: number }
  >();

  function remember(key: string, value: T, live: boolean, ttl: number) {
    if (memory.size >= MEMORY_CACHE_LIMIT) memory.clear();
    memory.set(key, { value, live, expiresAt: Date.now() + ttl * 1000 });
  }

  // `live` is false when the fallback was served. Never throws.
  return async function get(
    key: string,
    load: () => Promise<T>,
    fallback: T,
  ): Promise<{ value: T; live: boolean }> {
    const cached = memory.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached;

    const redisKey = `${options.name}:v1:${key}`;
    const redis = getRedis();
    if (redis) {
      try {
        const raw = await redis.get(redisKey);
        if (raw) {
          const value = options.schema.parse(JSON.parse(raw));
          remember(key, value, true, options.ttlSeconds);
          return { value, live: true };
        }
      } catch (err) {
        console.error(
          `[${options.name}] cache read failed`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    try {
      const value = await load();
      remember(key, value, true, options.ttlSeconds);
      if (redis) {
        try {
          await redis.set(
            redisKey,
            JSON.stringify(value),
            "EX",
            options.ttlSeconds,
          );
        } catch (err) {
          console.error(
            `[${options.name}] cache write failed`,
            err instanceof Error ? err.message : err,
          );
        }
      }
      return { value, live: true };
    } catch (err) {
      console.error(
        `[${options.name}] load failed, using fallback`,
        err instanceof Error ? err.message : err,
      );
      remember(key, fallback, false, options.failureTtlSeconds);
      return { value: fallback, live: false };
    }
  };
}
