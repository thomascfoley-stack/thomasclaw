"use client";

import { useState } from "react";
import { Copy, Send } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  showErrorToast,
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import type { RadarParams } from "./radar-format";

type Step =
  | { kind: "choose" }
  | { kind: "markdown"; markdown: string }
  | {
      kind: "slack";
      actionId: string;
      previewHash: string;
      previewLines: string[];
      channelLabel: string;
      asEmail: string | null;
    };

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showSuccessToast("Copied");
  } catch {
    showInfoToast("Copy it from the box below");
  }
}

// Share this brief (docs/radar-redesign-plan.md 6.2): Markdown to paste, or
// a Slack post that the user approves on its preview. Never a public link.
export function ShareBriefDialog({
  open,
  onOpenChange,
  params,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  params: RadarParams;
}) {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const shareBrief = trpc.radar.shareBrief.useMutation();
  const approve = trpc.radar.approveAction.useMutation();
  const cancel = trpc.radar.cancelAction.useMutation();
  const windowLabel = RADAR_WINDOW_LABELS[params.window].label;

  const close = (next: boolean) => {
    if (!next) setStep({ kind: "choose" });
    onOpenChange(next);
  };

  const handleMarkdown = async () => {
    try {
      const res = await shareBrief.mutateAsync({
        window: params.window,
        icpOnly: params.icpOnly,
        destination: "markdown",
      });
      if (res.destination !== "markdown") return;
      setStep({ kind: "markdown", markdown: res.markdown });
      await copyText(res.markdown);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleSlackPreview = async () => {
    try {
      const res = await shareBrief.mutateAsync({
        window: params.window,
        icpOnly: params.icpOnly,
        destination: "slack",
      });
      if (res.destination !== "slack") return;
      setStep({
        kind: "slack",
        actionId: res.action.id,
        previewHash: res.previewHash,
        previewLines: res.previewLines,
        channelLabel: res.channelLabel,
        asEmail: res.asEmail,
      });
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleCancel = async (actionId: string) => {
    try {
      await cancel.mutateAsync({ actionId });
    } catch {
      // A draft that already changed is fine to leave behind.
    }
    setStep({ kind: "choose" });
  };

  const handleApprove = async (s: Extract<Step, { kind: "slack" }>) => {
    try {
      const res = await approve.mutateAsync({
        actionId: s.actionId,
        previewHash: s.previewHash,
      });
      switch (res.outcome.outcome) {
        case "sent":
          showSuccessToast(`Posted to ${s.channelLabel}`);
          break;
        case "released":
          showErrorToast(
            `Slack refused the post (${res.outcome.error}). Try again or check Settings → Slack.`,
          );
          break;
        case "unknown":
          showInfoToast(
            `Slack did not confirm the post. Check ${s.channelLabel} before posting again.`,
          );
          break;
        case "skipped":
          showInfoToast("This post was already handled.");
          break;
      }
      close(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share this brief</DialogTitle>
          <DialogDescription>
            {`The brief sentence plus the Act-now and Worth-a-look accounts, ${windowLabel}.`}
          </DialogDescription>
        </DialogHeader>

        {step.kind === "choose" && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              className="min-h-11 flex-1"
              onClick={() => void handleMarkdown()}
              disabled={shareBrief.isPending}
            >
              {shareBrief.isPending ? <Spinner /> : <Copy />}
              Copy as Markdown
            </Button>
            <Button
              type="button"
              className="min-h-11 flex-1"
              onClick={() => void handleSlackPreview()}
              disabled={shareBrief.isPending}
            >
              {shareBrief.isPending ? <Spinner /> : <Send />}
              Post to Slack
            </Button>
          </div>
        )}

        {step.kind === "markdown" && (
          <div className="space-y-3">
            <Textarea
              readOnly
              value={step.markdown}
              aria-label="Brief as Markdown"
              className="h-64 font-mono text-xs"
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep({ kind: "choose" })}
              >
                Back
              </Button>
              <Button
                type="button"
                onClick={() => void copyText(step.markdown)}
              >
                <Copy />
                Copy again
              </Button>
            </DialogFooter>
          </div>
        )}

        {step.kind === "slack" && (
          <div className="space-y-3">
            <div className="bg-muted/40 max-h-72 overflow-y-auto rounded-md border p-3 text-xs whitespace-pre-wrap">
              {step.previewLines.join("\n")}
            </div>
            <p className="text-muted-foreground text-sm">
              {`Posts to ${step.channelLabel}${step.asEmail ? ` as ${step.asEmail}` : ""}. A Slack post cannot be unsent.`}
            </p>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleCancel(step.actionId)}
                disabled={approve.isPending}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => void handleApprove(step)}
                disabled={approve.isPending}
              >
                {approve.isPending ? <Spinner /> : <Send />}
                Post to Slack
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
