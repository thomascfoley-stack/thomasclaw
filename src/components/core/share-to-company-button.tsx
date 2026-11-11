"use client";

import { Share2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { AlertDialog } from "~/components/core/confirm-dialog";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import type { ShareToCompanyInput } from "~/server/api/routers/office/spaces/shareToCompany.schema";

// "Share to the company brain" for a memory or a chat answer. Renders
// nothing for anyone who isn't an employee.
export function ShareToCompanyButton({
  input,
  preview,
  className,
}: {
  input: ShareToCompanyInput;
  preview: string;
  className?: string;
}) {
  const utils = trpc.useUtils();
  const { data } = trpc.office.spaces.company.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const share = trpc.office.spaces.shareToCompany.useMutation({
    onSuccess: () => void utils.office.spaces.listItems.invalidate(),
  });
  if (!data?.member) return null;

  const short = preview.length > 160 ? `${preview.slice(0, 160)}…` : preview;
  return (
    <AlertDialog
      title={`Share with everyone at ${data.name}?`}
      description={`"${short}" goes into the company brain with your name on it. Every employee's agent can read it; you can delete it from the ${data.name} space in the Office.`}
      confirmLabel="Share"
      isPending={share.isPending}
      onConfirm={async () => {
        try {
          await share.mutateAsync(input);
          showSuccessToast(`Shared to the ${data.name} company brain`);
        } catch (error) {
          showTrpcErrorToast(error);
        }
      }}
      trigger={
        <Button
          variant="ghost"
          size="icon"
          className={cn("text-muted-foreground h-7 w-7 shrink-0", className)}
          disabled={share.isPending}
          aria-label="Share to the company brain"
          title="Share to the company brain"
        >
          <Share2 className="h-4 w-4" />
        </Button>
      }
    />
  );
}
