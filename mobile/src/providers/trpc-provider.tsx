import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { useMemo, useState, type ReactNode } from "react";
import SuperJSON from "superjson";
import { isUnauthorized } from "../lib/errors";
import { trpc } from "../lib/trpc";
import { useAuth } from "./auth-provider";

// tRPC against the same server router the web app uses, authenticated with
// the bearer session token instead of a cookie.
export function TrpcProvider({ children }: { children: ReactNode }) {
  const { state, apiUrl, forgetSession } = useAuth();
  const token = state.status === "signed-in" ? state.token : null;

  const [queryClient] = useState(() => {
    const onError = (error: Error) => {
      if (isUnauthorized(error)) void forgetSession();
    };
    return new QueryClient({
      queryCache: new QueryCache({ onError }),
      mutationCache: new MutationCache({ onError }),
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          retry: (failureCount, error) =>
            !isUnauthorized(error) && failureCount < 2,
        },
      },
    });
  });

  const trpcClient = useMemo(
    () =>
      trpc.createClient({
        links: [
          httpBatchLink({
            transformer: SuperJSON,
            url: `${apiUrl}/api/trpc`,
            headers: () => ({
              "x-trpc-source": "expo",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            }),
          }),
        ],
      }),
    [apiUrl, token],
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>
  );
}
