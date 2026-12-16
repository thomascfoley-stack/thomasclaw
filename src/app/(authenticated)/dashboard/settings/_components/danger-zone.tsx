"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "~/components/ui/dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Spinner } from "~/components/ui/spinner";
import { HydraCopyChoice } from "./hydra-copy-choice";

const CONFIRM_TEXT = "delete my agent";

export function DangerZone() {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleteCopy, setDeleteCopy] = useState(false);
  // A copy in their own HydraDB that should have gone with the agent.
  const [leftCollection, setLeftCollection] = useState<string | null>(null);
  const router = useRouter();
  const utils = trpc.useUtils();
  const { data: hydra } = trpc.trustclaw.getHydraKeyStatus.useQuery();

  const leave = async () => {
    showSuccessToast("Agent deleted");
    // Drop all cached instance state so onboarding doesn't render stale data.
    await utils.invalidate();
    router.push("/dashboard");
  };

  const deleteInstance = trpc.trustclaw.deleteInstance.useMutation({
    onSuccess: async (result) => {
      if (result.leftCollection) setLeftCollection(result.leftCollection);
      else await leave();
    },
    onError: trpcToastOnError,
  });

  const isConfirmed = confirmText === CONFIRM_TEXT;

  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <CardTitle className="text-destructive">Danger zone</CardTitle>
        <CardDescription>This can&apos;t be undone.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium">Delete my agent</p>
            <p className="text-muted-foreground text-sm">
              Permanently deletes your agent and everything in it: conversations
              and messages, memories, buckets and knowledge sources, scheduled
              tasks, personalities, skills, custom models, MCP servers, saved
              API keys, your Telegram link and generated images. Your login is
              kept, so you can sign in and set up a fresh agent afterwards.
            </p>
          </div>
          <Dialog
            open={open}
            onOpenChange={(v) => {
              setOpen(v);
              if (v) return;
              setConfirmText("");
              setDeleteCopy(false);
              if (leftCollection) void leave();
            }}
          >
            <Button
              variant="destructive"
              className="h-11 shrink-0 sm:h-9"
              onClick={() => setOpen(true)}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete agent
            </Button>
            {leftCollection ? (
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Your agent is deleted</DialogTitle>
                  <DialogDescription className="break-words">
                    The copy in your HydraDB couldn&apos;t be deleted. To do it
                    yourself, delete the collection {leftCollection} there.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button>OK</Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            ) : (
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Delete your agent?</DialogTitle>
                  <DialogDescription>
                    This can&apos;t be undone. Conversations, memories,
                    knowledge sources, scheduled tasks, personalities, skills,
                    custom models, MCP servers, saved API keys and settings are
                    permanently deleted. Your login is kept.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-2 py-4">
                  <Label htmlFor="delete-confirm-text">
                    Type <strong>{CONFIRM_TEXT}</strong> to confirm
                  </Label>
                  <Input
                    id="delete-confirm-text"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder={CONFIRM_TEXT}
                  />
                </div>
                {hydra?.copyOn && (
                  <HydraCopyChoice
                    label="Also delete the copy in my HydraDB"
                    otherwise="Otherwise it stays there."
                    checked={deleteCopy}
                    onChange={setDeleteCopy}
                    disabled={deleteInstance.isPending}
                  />
                )}
                <DialogFooter>
                  <DialogClose asChild>
                    <Button variant="ghost" disabled={deleteInstance.isPending}>
                      Cancel
                    </Button>
                  </DialogClose>
                  <Button
                    variant="destructive"
                    disabled={!isConfirmed || deleteInstance.isPending}
                    onClick={() =>
                      void deleteInstance.mutateAsync({ deleteCopy })
                    }
                  >
                    {deleteInstance.isPending ? (
                      <>
                        <Spinner className="mr-2" />
                        Deleting...
                      </>
                    ) : (
                      "Delete agent"
                    )}
                  </Button>
                </DialogFooter>
              </DialogContent>
            )}
          </Dialog>
        </div>
      </CardContent>
    </Card>
  );
}
