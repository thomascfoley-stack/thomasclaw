"use client";

import { History } from "lucide-react";
import dayjs from "~/lib/dayjs";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";

// Past chats copied into HydraDB, one document per reply. New replies are
// recorded as they happen; this covers the ones from before.
export function ChatHistoryCard() {
  const utils = trpc.useUtils();
  const history = trpc.assistant.sources.chatHistory.useQuery(undefined, {
    refetchInterval: (query) =>
      query.state.data && !query.state.data.doneAt ? 10_000 : false,
  });
  const start = trpc.assistant.sources.importChatHistory.useMutation({
    onSuccess: () => void utils.assistant.sources.chatHistory.invalidate(),
  });
  const data = history.data;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Chat history</CardTitle>
          {data ? (
            data.doneAt ? (
              <Badge>Up to date</Badge>
            ) : (
              <Badge variant="secondary">Importing</Badge>
            )
          ) : null}
        </div>
        <CardDescription>
          {!data
            ? "Loading…"
            : !data.hydraConfigured
              ? "HydraDB is not configured on this deployment."
              : data.doneAt
                ? `All ${data.replies} replies are in memory. New ones are added as they happen.`
                : data.through
                  ? `${data.replies} replies in all; copied through ${dayjs(data.through).format("D MMM YYYY")}. It keeps going in the background.`
                  : `${data.replies} past replies are waiting to be copied into memory. This starts at the daily sync, or now.`}
        </CardDescription>
      </CardHeader>
      {data && data.hydraConfigured && !data.doneAt ? (
        <CardFooter>
          <Button
            size="sm"
            variant="outline"
            className="min-h-9"
            disabled={start.isPending}
            onClick={() =>
              void start.mutateAsync().then(
                () =>
                  showSuccessToast(
                    "Copying your chat history into memory. It keeps going in the background.",
                  ),
                (error: unknown) => showTrpcErrorToast(error),
              )
            }
          >
            {start.isPending ? (
              <Spinner />
            ) : (
              <History aria-hidden="true" className="size-4" />
            )}
            Import now
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}
