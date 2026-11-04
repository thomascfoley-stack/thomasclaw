"use client";

import { Pause, Play } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { AlertDialog } from "~/components/core/confirm-dialog";
import {
  showSuccessToast,
  showTrpcErrorToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { stamp } from "./sdr-format";

type Campaign = RouterOutputs["sdr"]["getCampaigns"]["campaigns"][number];

const LANE_LABEL = {
  email_outbound: "SDR 1",
  linkedin_outbound: "SDR 3",
} as const;

function statusVariant(
  status: string,
): "default" | "secondary" | "outline" | "destructive" {
  if (status === "active") return "default";
  if (status === "paused") return "secondary";
  return "outline";
}

export function CampaignRow({
  campaign,
  busy,
}: {
  campaign: Campaign;
  busy: boolean;
}) {
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.sdr.getCampaigns.invalidate();
    void utils.sdr.getOverview.invalidate();
  };
  const setStatus = trpc.sdr.setCampaignStatus.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const assign = trpc.sdr.assignCampaign.useMutation({ onSuccess: refresh });
  const pending = setStatus.isPending || assign.isPending;
  const canToggle =
    campaign.status === "active" || campaign.status === "paused";

  const toggle = async () => {
    const status = campaign.status === "active" ? "paused" : "active";
    try {
      await setStatus.mutateAsync({ campaignId: campaign.id, status });
      showSuccessToast(
        status === "paused"
          ? "Campaign paused in Monaco."
          : "Campaign active in Monaco.",
      );
    } catch {
      // Toasted by onError.
    }
  };

  const use = async (lane: "email_outbound" | "linkedin_outbound") => {
    try {
      await assign.mutateAsync({ lane, campaignId: campaign.id });
      showSuccessToast(`${LANE_LABEL[lane]} now enrols into ${campaign.name}.`);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{campaign.name}</span>
          <Badge variant={statusVariant(campaign.status)}>
            {campaign.status}
          </Badge>
          {campaign.usedBy.map((lane) => (
            <Badge key={lane} variant="outline">
              {LANE_LABEL[lane]} enrols here
            </Badge>
          ))}
          {campaign.prioritized ? (
            <Badge variant="outline">prioritised</Badge>
          ) : null}
        </div>
        <p className="text-muted-foreground text-xs">
          {campaign.templateName
            ? `Template ${campaign.templateName}`
            : "Template not listed"}
          {campaign.createdAt ? ` · created ${stamp(campaign.createdAt)}` : ""}
          {campaign.endDate ? ` · ends ${campaign.endDate}` : ""}
          <span className="font-mono"> · {campaign.id.slice(0, 8)}…</span>
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {canToggle ? (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-9"
            disabled={pending || busy}
            onClick={() => void toggle()}
          >
            {setStatus.isPending ? (
              <Spinner />
            ) : campaign.status === "active" ? (
              <Pause className="size-4" />
            ) : (
              <Play className="size-4" />
            )}
            {campaign.status === "active" ? "Pause" : "Resume"}
          </Button>
        ) : null}
        {(["email_outbound", "linkedin_outbound"] as const)
          .filter((lane) => !campaign.usedBy.includes(lane))
          .map((lane) => (
            <AlertDialog
              key={lane}
              title={`Point ${LANE_LABEL[lane]} at ${campaign.name}?`}
              description={`From its next run, ${LANE_LABEL[lane]} enrols people into this campaign instead of its current one. The template must be ${lane === "email_outbound" ? "an email" : "a LinkedIn"} template; the server checks. Today's cap counts what is already in it.`}
              confirmLabel={`Use for ${LANE_LABEL[lane]}`}
              confirmVariant="default"
              isPending={assign.isPending}
              onConfirm={() => use(lane)}
              trigger={
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11 sm:min-h-9"
                  disabled={pending || busy}
                >
                  Use for {LANE_LABEL[lane]}
                </Button>
              }
            />
          ))}
      </div>
    </div>
  );
}
