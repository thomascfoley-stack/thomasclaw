"use client";

import { UsersRound } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";

export function RefreshRosterButton({
  variant = "outline",
}: {
  variant?: "outline" | "default";
}) {
  const utils = trpc.useUtils();
  const refresh = trpc.radar.runRosterRefreshNow.useMutation({
    onSuccess: () => void utils.radar.invalidate(),
  });

  const handleClick = async () => {
    try {
      const result = await refresh.mutateAsync({});
      if (result.status === "started") {
        showSuccessToast(
          "Roster refresh started. Changes arrive in 5 to 20 minutes.",
        );
      } else {
        showInfoToast(result.message);
      }
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Button
      variant={variant}
      onClick={() => void handleClick()}
      disabled={refresh.isPending}
    >
      {refresh.isPending ? <Spinner /> : <UsersRound />}
      Refresh roster now
    </Button>
  );
}
