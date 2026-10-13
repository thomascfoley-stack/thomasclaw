"use client";

import { Play } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";

export function RunScanButton({
  disabled = false,
  label = "Run scan now",
}: {
  disabled?: boolean;
  label?: string;
}) {
  const utils = trpc.useUtils();
  const runScan = trpc.radar.runScanNow.useMutation({
    onSuccess: () => void utils.radar.invalidate(),
  });

  const handleClick = async () => {
    try {
      const result = await runScan.mutateAsync({});
      if (result.status === "started") {
        showSuccessToast(
          `Scan started (${result.runsPlanned} runs). Results arrive in 5 to 20 minutes.`,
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
      onClick={() => void handleClick()}
      disabled={disabled || runScan.isPending}
    >
      {runScan.isPending ? <Spinner /> : <Play />}
      {label}
    </Button>
  );
}
