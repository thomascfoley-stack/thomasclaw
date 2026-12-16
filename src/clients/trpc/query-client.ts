import {
  defaultShouldDehydrateQuery,
  MutationCache,
  QueryCache,
  QueryClient,
} from "@tanstack/react-query";
import SuperJSON from "superjson";
import { cache } from "react";
import { leaveForLogin } from "~/lib/leave-page";
import { isSignedOutError, redirectToLoginOnUnauthorized } from "./errors";

// Not the cache's onError: that only runs once every retry has failed, seconds
// into a page that can't load any more.
const createQueryCache = () => {
  const queryCache = new QueryCache();
  queryCache.subscribe((event) => {
    if (event.type !== "updated") return;
    const { action } = event;
    if (action.type !== "failed" && action.type !== "error") return;
    if (isSignedOutError(action.error)) leaveForLogin();
  });
  return queryCache;
};

export const createQueryClient = () =>
  new QueryClient({
    queryCache: createQueryCache(),
    mutationCache: new MutationCache({
      onError: redirectToLoginOnUnauthorized,
    }),
    defaultOptions: {
      queries: {
        // With SSR, we usually want to set some default staleTime
        // above 0 to avoid refetching immediately on the client
        staleTime: 30 * 1000,
      },
      dehydrate: {
        serializeData: SuperJSON.serialize,
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) ||
          query.state.status === "pending",
      },
      hydrate: {
        deserializeData: SuperJSON.deserialize,
      },
    },
  });

/** Cached query client for server-side use. */
export const getQueryClient = cache(createQueryClient);
