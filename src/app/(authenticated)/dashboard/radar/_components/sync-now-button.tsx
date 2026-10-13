"use client";

import { RefreshCw } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  showErrorToast,
  showInfoToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";

export function SyncNowButton() {
  const utils = trpc.useUtils();
  const syncNow = trpc.radar.syncNow.useMutation();

  const handleClick = async () => {
    try {
      const result = await syncNow.mutateAsync({});
      if (result.dispatched) {
        showInfoToast("Syncing: runs are being checked");
        setTimeout(() => void utils.radar.invalidate(), 5_000);
      } else {
        showErrorToast(
          "Couldn't start a sync (NEXT_PUBLIC_APP_URL unreachable)",
        );
      }
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Button
      variant="outline"
      onClick={() => void handleClick()}
      disabled={syncNow.isPending}
    >
      {syncNow.isPending ? <Spinner /> : <RefreshCw />}
      Sync now
    </Button>
  );
}
