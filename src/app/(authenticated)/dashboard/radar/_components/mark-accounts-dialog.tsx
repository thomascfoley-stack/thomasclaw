"use client";

import { useState } from "react";
import { BookmarkCheck } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import {
  ACCOUNT_MARK_LABELS,
  MARK_NOTE_MAX,
  type AccountMark,
} from "~/server/radar/config";
import { MarkFromHubspot } from "./mark-from-hubspot";
import { MarkFromList } from "./mark-from-list";
import { MarkFromQueue } from "./mark-from-queue";
import { MarkSelect } from "./mark-select";
import type { RadarParams } from "./radar-format";

// Mark many accounts at once (docs/radar-marks.md): pick them from the
// queue, paste a CRM export, or match the user's HubSpot.
export function MarkAccountsDialog({ params }: { params: RadarParams }) {
  const [open, setOpen] = useState(false);
  const [mark, setMark] = useState<AccountMark>("in_crm");
  const [note, setNote] = useState("");
  const utils = trpc.useUtils();
  const markAccounts = trpc.radar.markAccounts.useMutation({
    onSuccess: () => {
      void utils.radar.getQueue.invalidate();
      void utils.radar.getFeed.invalidate();
      void utils.radar.getSummary.invalidate();
      void utils.radar.getMarkedAccounts.invalidate();
    },
  });

  const submit = async (
    companyIds: string[],
    source: "bulk" | "crm_match",
    asMark: AccountMark,
    crmRefs?: Record<string, string>,
  ): Promise<boolean> => {
    try {
      const res = await markAccounts.mutateAsync({
        companyIds,
        mark: asMark,
        note: note.trim() || undefined,
        source,
        crmRefs,
      });
      showSuccessToast(
        `Marked ${res.marked} account${res.marked === 1 ? "" : "s"} ${ACCOUNT_MARK_LABELS[asMark].label}. They won't show again.`,
      );
      return true;
    } catch (error) {
      showTrpcErrorToast(error);
      return false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="min-h-11 sm:min-h-9">
          <BookmarkCheck />
          Mark accounts
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Mark accounts you already handled</DialogTitle>
          <DialogDescription>
            Marked accounts leave the queue, the feed and Slack for good, even
            when new activity arrives. Clear a mark under Marked.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="bulk-mark-select">Mark as</Label>
            <MarkSelect id="bulk-mark-select" value={mark} onChange={setMark} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bulk-mark-note">Note (optional)</Label>
            <Input
              id="bulk-mark-note"
              className="h-11 sm:h-9"
              value={note}
              maxLength={MARK_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
        <Tabs defaultValue="queue" className="space-y-3">
          <TabsList className="w-full">
            <TabsTrigger value="queue" className="flex-1">
              From the queue
            </TabsTrigger>
            <TabsTrigger value="list" className="flex-1">
              Paste a list
            </TabsTrigger>
            <TabsTrigger value="hubspot" className="flex-1">
              HubSpot
            </TabsTrigger>
          </TabsList>
          <TabsContent value="queue">
            <MarkFromQueue
              params={params}
              pending={markAccounts.isPending}
              onMark={(ids) => submit(ids, "bulk", mark)}
            />
          </TabsContent>
          <TabsContent value="list">
            <MarkFromList
              pending={markAccounts.isPending}
              onMark={(ids) => submit(ids, "bulk", mark)}
            />
          </TabsContent>
          <TabsContent value="hubspot">
            <MarkFromHubspot
              pending={markAccounts.isPending}
              onMark={(ids, crmRefs) =>
                submit(ids, "crm_match", "in_crm", crmRefs)
              }
            />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
